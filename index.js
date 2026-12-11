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
  console.log('==========================================');
  console.log('  *** SCAN THIS QR CODE NOW ***');
  console.log('  WhatsApp > Settings > Linked devices > Link a device');
  console.log('==========================================');
  console.log('');

  // Generate QR as PNG file (for artifact download) AND print to terminal
  try {
    // Save as PNG so it can be downloaded as an artifact
    await QRCode.toFile('./qr-session.png', qr, { width: 512, margin: 2 });
    console.log('QR image saved to ./qr-session.png');
  } catch (e) {
    // ignore file errors
  }

  try {
    // Terminal QR (this is what worked in run #2 - keep it simple)
    const qrText = await QRCode.toString(qr, { type: 'terminal', small: true });
    console.log(qrText);
  } catch (e) {
    console.log('Could not render terminal QR:', e.message);
  }

  console.log('');
  console.log('==========================================');
  console.log('  *** SCANNING TIP ***');
  console.log('  1. Zoom your browser IN (Ctrl + scroll up) to enlarge');
  console.log('  2. Point your phone camera at the screen');
  console.log('  3. You have 10 minutes - take your time');
  console.log('==========================================\n');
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

  // 10-minute window: 300 x 2 seconds = 600 seconds
  console.log('Waiting up to 10 minutes for you to scan the QR...');
  for (let i = 0; i < 300 && !paired; i++) {
    if (i % 30 === 0 && i > 0) {
      console.log(`... still waiting, ${i * 2}s elapsed (${Math.ceil((300 - i) * 2 / 60)} min remaining)`);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }

  if (!paired) {
    console.log('LOGIN TIMED OUT after 10 minutes. Run this workflow again and scan the QR.');
    process.exit(1);
  }
  conn.end();
  console.log('LOGIN SAVED OK.');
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
