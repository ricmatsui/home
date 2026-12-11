from bluepy.btle import Scanner, DefaultDelegate, BTLEInternalError
from datadog import initialize, statsd

import datetime
import socket
import struct
import json
import asyncio
import os
from threading import Thread
import logging
import queue

initialize(statsd_host=os.environ['LIGHT_STATSD_HOST'])

logging.basicConfig()

logger = logging.getLogger('light')
logger.setLevel(logging.DEBUG)

def _encrypt_command(string):
    key = 171
    result = b''

    for i in bytes(string.encode('latin-1')):
        a = key ^ i
        key = a
        result += bytes([a])
    return result

def _decrypt_command(string):
    key = 171
    result = b''
    for i in bytes(string):
        a = key ^ i
        key = i
        result += bytes([a])
    return result.decode('latin-1')

class CommandProtocol:
    def __init__(self, command, on_complete):
        self.command = command
        self.on_complete = on_complete
        self.transport = None
        self.result = None

    def connection_made(self, transport):
        self.transport = transport
        self.transport.sendto(_encrypt_command(json.dumps(self.command)))
        logger.debug('Sent command')

    def datagram_received(self, data, addr):
        logger.debug('Received response')
        try:
            self.result = json.loads(_decrypt_command(data))
        except ValueError as error:
            if not self.on_complete.done():
                self.on_complete.set_exception(error)
        self.transport.close()

    def error_received(self, exception):
        if not self.on_complete.done():
            self.on_complete.set_exception(exception)

    def connection_lost(self, exc):
        if self.on_complete.cancelled():
            logger.debug('Command cancelled')
            return

        if self.on_complete.done():
            return

        if self.result:
            logger.debug('Command completed')
            self.on_complete.set_result(self.result)
            return

        logger.debug('Command exception')
        self.on_complete.set_exception(RuntimeError('Connection lost without a result'))

async def send_command(command):
    loop = asyncio.get_running_loop()
    on_complete = loop.create_future()
    transport, protocol = await loop.create_datagram_endpoint(
            lambda: CommandProtocol(command, on_complete),
            remote_addr=(os.environ['LIGHT_IP_ADDRESS'], 9999)
        )

    return transport, on_complete

async def blast_command(command, count):
    logger.info('Blast command: %s', json.dumps(command))
    commands = [await send_command(command) for _ in range(count)]

    loop = asyncio.get_running_loop()
    deadline = loop.time() + 1
    pending = {on_complete for _, on_complete in commands}
    errors = []

    try:
        while pending:
            done, pending = await asyncio.wait(
                    pending,
                    timeout=deadline - loop.time(),
                    return_when=asyncio.FIRST_COMPLETED
                    )

            if not done:
                break

            for on_complete in done:
                if on_complete.exception() is None:
                    return on_complete.result()
                errors.append(on_complete.exception())

        if pending:
            raise TimeoutError(f'No result from {count} commands, {len(errors)} failed and {len(pending)} timed out') from (errors[-1] if errors else None)
        raise RuntimeError(f'No result from {count} commands, all failed') from errors[-1]
    finally:
        for pending_complete in pending:
            pending_complete.cancel()

        logger.debug('Blast result: %s', json.dumps(dict(
            failed=len(errors),
            pending=len(pending))))

        for transport, _ in commands:
            transport.close()
        logger.debug('Blast transports closed')


async def toggle_light_with_retry():
    start = datetime.datetime.now()
    attempts = 0

    while datetime.datetime.now() < start + datetime.timedelta(minutes=1):
        try:
            attempts += 1
            await toggle_light()
            statsd.gauge('lightpuck.toggle_attempts_needed', attempts)
            return
        except Exception:
            logger.debug('Failed to toggle', exc_info=True)
            await asyncio.sleep(0.5)

    statsd.increment('lightpuck.toggle_retry_error')
    logger.error('Toggle retry error')

async def toggle_light():
    info_command = {
        'system': { 'get_sysinfo': {} }
    }

    context = {
        'child_ids': [
            os.environ['LIGHT_DEVICE_ID'] + os.environ['LIGHT_SOCKET'],
        ]
    }

    on_command = {
        'context': context,
        'system': {
            'set_relay_state': {
                'state': 1,
            },
        },
    }

    off_command = {
        'context': context,
        'system': {
            'set_relay_state': {
                'state': 0,
            },
        },
    }

    try:
        logger.info('Toggle start')
        info = await blast_command(info_command, 10)
        statsd.increment('lightpuck.toggle_info')
        light = next(light for light in info['system']['get_sysinfo']['children'] if light['id'] == os.environ['LIGHT_SOCKET'])
        logger.debug('Light status: %s', json.dumps(light))

        light_on = light['state'] == 1
        logger.debug('Light on: %s', light_on)

        if light_on:
            logger.info('Toggle off')
            await blast_command(off_command, 10)
            statsd.increment('lightpuck.toggle_off')
        else:
            logger.info('Toggle on')
            await blast_command(on_command, 10)
            statsd.increment('lightpuck.toggle_on')
    except:
        statsd.increment('lightpuck.toggle_error')
        logger.error('Toggle error')
        raise

SERVICE_16_BIT_DATA_TYPE = 0x16

def parse_service_data(raw_data):
    service_data = {}

    while len(raw_data) >= 2:
        data_length, data_type = struct.unpack_from('<BB', raw_data)
        element_length = data_length + 1

        if data_type == SERVICE_16_BIT_DATA_TYPE:
            data_value = raw_data[2:element_length]

            service_value_length = len(data_value) - 2
            service_id, service_value = struct.unpack_from(f'<H{service_value_length}s', data_value)

            service_data[service_id] = service_value

        raw_data = raw_data[element_length:]

    return service_data

toggle_queue = queue.Queue()

async def process_toggle_queue():
    while True:
        toggle_queue.get()

        await toggle_light_with_retry()

        last = datetime.datetime.now()

        while datetime.datetime.now() < last + datetime.timedelta(seconds=2):
            await asyncio.sleep(0.1)

            while True:
                try:
                    toggle_queue.get(block=False)
                    last = datetime.datetime.now()
                except queue.Empty:
                    break

toggle_thread = Thread(target=lambda: asyncio.run(process_toggle_queue()))
toggle_thread.daemon = True
toggle_thread.start()

class ScanDelegate(DefaultDelegate):
    def __init__(self):
        DefaultDelegate.__init__(self)
        self.last_button_press_by_addr = {}

    def handleDiscovery(self, dev, isNewDev, isNewData):
        if dev.addr not in os.environ['LIGHT_PUCK_MAC_ADDRESSES'].split(','):
            return

        tags = ['puck:' + dev.addr[-5:].replace(':', '')];
        statsd.increment('lightpuck.discovery', tags=tags)
        logger.debug('Light puck discovery')

        try:
            service_data = parse_service_data(dev.rawData)

            battery = service_data[0x180f][0]
            temperature_whole, temperature_decimal = service_data[0x1809]
            button_pressed, button_press_count, button_checksum = service_data[0x1815]

            temperature = (temperature_whole + temperature_decimal/10.0)*1.8+32

            logger.info('Light puck data: %s', json.dumps(dict(
                address=dev.addr,
                battery=battery,
                temperature=temperature,
                button_pressed=button_pressed,
                button_press_count=button_press_count,
                raw_data_hex=dev.rawData.hex(),
                service_data=str(service_data)
                )))
            statsd.gauge('lightpuck.battery', battery, tags=tags)
            statsd.gauge('lightpuck.temperature', temperature, tags=tags)

            if button_pressed not in [0, 1]:
                statsd.increment('lightpuck.invalid_button_pressed', tags=tags)
                logger.warning('Invalid button pressed value')
                return

            if button_checksum != ((button_pressed + button_press_count + 0x18 + 0x15) % 256):
                statsd.increment('lightpuck.invalid_button_checksum', tags=tags)
                logger.warning('Invalid button checksum value')
                return

            if dev.addr in self.last_button_press_by_addr:
                last_button_press = self.last_button_press_by_addr[dev.addr]

                if last_button_press != button_press_count and button_pressed:
                    diff_press_count = button_press_count
                    if diff_press_count < last_button_press:
                        diff_press_count += 256

                    statsd.increment('lightpuck.button_pressed', value=diff_press_count-last_button_press, tags=tags)
                    toggle_queue.put('toggle')

            self.last_button_press_by_addr[dev.addr] = button_press_count


        except:
            statsd.increment('lightpuck.parse_data_failed', tags=tags)
            logger.warning('Light puck failed to parse data: %s', json.dumps(dict(
                address=dev.addr,
                raw_data_hex=dev.rawData.hex(),
            )))


async def monitor():
    logger.info('Monitor started')

    while True:
        successful = False
        attempts = 0

        while not successful:
            try:
                attempts += 1
                transport, on_complete = await send_command({
                    'system': { 'get_sysinfo': {} }
                    })

                try:
                    await asyncio.wait_for(on_complete, timeout=10)

                    if on_complete.result()['system']['get_sysinfo']['sw_ver']:
                        logger.info('Monitor passed')
                        statsd.increment('lightpuck.monitor.passed')
                        successful = True
                    else:
                        raise RuntimeError('Incomplete result')
                finally:
                    transport.close()
            except:
                logger.error('Monitor error')
                statsd.increment('lightpuck.monitor.error')
                await asyncio.sleep(1)

        logger.info('Monitor attempts needed: %d', attempts)
        statsd.gauge('lightpuck.monitor.attempts_needed', attempts)
        await asyncio.sleep(300)

    logger.error('Monitor ended')

monitor_thread = Thread(target=lambda: asyncio.run(monitor()))
monitor_thread.daemon = True
monitor_thread.start()


scanner = Scanner().withDelegate(ScanDelegate())

try:
    statsd.increment('lightpuck.scan_start')
    scanner.start(passive=True)
    processed_without_devices_count = 0

    while True:
        statsd.increment('lightpuck.scan')
        scanner.clear()

        try:
            scanner.process(10)
        except BTLEInternalError as error:
            logger.debug('Scanner error: %s', error)
            if not error.message.startswith('Address type changed during scan'):
                raise

        if len(scanner.getDevices()) > 0:
            processed_without_devices_count = 0
        else:
            processed_without_devices_count += 1

        if processed_without_devices_count > 2:
            statsd.increment('lightpuck.reset_hci')
            os.system('hciconfig hci0 reset')

            statsd.increment('lightpuck.scan_not_finding_devices')
            raise RuntimeError('Scanner not finding devices')
finally:
    scanner.stop()
