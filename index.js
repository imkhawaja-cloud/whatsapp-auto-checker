/**
 * Automatic checks + WhatsApp report sender.
 *   node index.js login  -> one-time QR login  (via the "WhatsApp Login" workflow)
 *   node index.js check  -> run checks + send a WhatsApp report (on schedule)
 */
import pino from 'pino';
import QRCode from 'qrcode';
import {
  default as makeWASocket,
  useMultiFileAuthState,
  fetchLatestBaileysVersion,
} from '@whiskeysockets/baileys';
import { TARGET_NUMBER, CHECKS } from './config.js';

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  transport: {
    target: 'pino-pretty',
    options: { colorize: false, translateTime: 'SYS:standard', singleLine: false },
  },
});

const targetJid = () => `${TARGET_NUMBER.replace(/[^\d]/g, '')}@s.whatsapp.net`;

async function openConnection() {
  const { state, saveCreds } = await useMultiFileAuthState('./.whatsmeow');
  const { version } = await fetchLatestBaileysVersion();
  const conn = makeWASocket({ version, logger, auth: state });
  conn.ev.on('creds.update', saveCreds);
  return conn;
}

function waitForOpen(conn, ms = 30000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new Error(
            'Timed out connecting to WhatsApp. Re-run the "WhatsApp Login" workflow and scan the QR again.',
          ),
        ),
      ms,
    );
    conn.ev.on('connection.update', ({ status }) => {
      if (status === 'open') {
        clearTimeout(timer);
        resolve();
      }
    });
    if (conn.ws?.ready) {
      clearTimeout(timer);
      resolve();
    }
  });
}

async function showQR(qr) {
  console.log('\n');
  console.log('╔══════════════════════════════════════════════════╗');
  console.log('║   WHATSAPP LOGIN - SCAN THIS QR CODE NOW      ║');
  console.log('║   Phone: Settings > Linked devices > Link device  ║');
  console.log('║   ZOOM IN ON YOUR BROWSER TO MAKE IT BIGGER  ║');
  console.log('╚══════════════════════════════════════════════════╝');
  console.log('\n');
  try {
    // small: false = LARGER QR code, much easier to scan from a screen
    const qrText = await QRCode.toString(qr, {
      type: 'terminal',
      small: false,
      margin: 2,
      terms: {
        modules: { dark: ' █ ' },
        empty: '   ',
      },
    });
    console.log(qrText);
  } catch (e) {
    // Fallback: even simpler rendering
    const qrText = await QRCode.toString(qr, { type: 'terminal', small: true });
    console.log(qrText);
  }
  console.log('\n');
  console.log('══════════════════════════════════════════════════');
  console.log('  Waiting for you to scan (up to 3 minutes)...');
  console.log('  ZOOM YOUR BROWSER IN (Ctrl + scroll) for a bigger QR');
  console.log('══════════════════════════════════════════════════\n');
}

async function login() {
  const conn = await openConnection();
  let paired = false;
  conn.ev.on('connection.update', ({ status, qr, lastDisconnect }) => {
    if (qr) showQR(qr);
    if (status === 'open') {
      paired = true;
      console.log('LINKED SUCCESSFULLY. Saving session...');
    }
    if (status === 'close') {
      if (lastDisconnect?.error?.output?.statusCode === 401) {
        console.log('Session logged out (device unlinked?). Please scan again next run.');
      }
    }
  });
  for (let i = 0; i < 90 && !paired; i++) await new Promise((r) => setTimeout(r, 2000));
  if (!paired) {
    console.log('LOGIN TIMED OUT - the QR was not scanned in time. Run this workflow again and scan it.');
    process.exit(1);
  }
  conn.end();
  console.log('LOGIN SAVED OK. You can close this run.');
}

async function runChecks() {
  const results = [];
  for (const check of CHECKS) {
    try {
      const { ok, detail } = await check.run();
      results.push({ name: check.name, ok, detail: detail || '' });
    } catch (e) {
      results.push({ name: check.name, ok: false, detail: e.message || 'error' });
    }
  }
  const down = results.filter((r) => !r.ok);
  const lines = [
    '=== Automatic check report ===',
    new Date().toUTCString(),
    down.length === 0
      ? `All ${results.length} checks PASSED.`
      : `${down.length} of ${results.length} checks FAILED:`,
  ];
  for (const r of results) {
    lines.push(`${r.ok ? '[PASS]' : '[FAIL]'} ${r.name}${r.detail ? ` - ${r.detail}` : ''}`);
  }
  return lines.join('\n');
}

async function send(message) {
  const conn = await openConnection();
  conn.ev.on('connection.update', ({ qr }) => {
    if (qr) {
      console.error('WHATSAPP SESSION MISSING OR EXPIRED. Re-run the "WhatsApp Login" workflow and scan the QR.');
      process.exit(2);
    }
  });
  await waitForOpen(conn);
  await conn.sendMessage(targetJid(), { text: message });
  console.log('WHATSAPP REPORT SENT to', TARGET_NUMBER);
  conn.end();
}

const mode = process.argv[2] || 'check';
if (mode === 'login') {
  login().catch((e) => {
    console.error('LOGIN FAILED:', e.message);
    process.exit(1);
  });
} else {
  (async () => {
    const report = await runChecks();
    console.log(report);
    await send(report);
  })().catch((e) => {
    console.error('CHECK RUN FAILED:', e.message);
    process.exit(1);
  });
}
