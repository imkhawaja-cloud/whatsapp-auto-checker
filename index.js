/**
 * Automatic checks + WhatsApp report sender.
 *   node index.js login  -> one-time pairing-code login  (via the "WhatsApp Login" workflow)
 *   node index.js check  -> run checks + send a WhatsApp report (on schedule)
 *
 * Login uses a 12-digit PAIRING CODE (no QR scanning needed).
 * On your phone: WhatsApp > Settings > Linked devices > Link a device
 *   > "Link without scanning QR code" > enter your number > enter the 12-digit code
 */
import pino from 'pino';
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
const phoneDigits = TARGET_NUMBER.replace(/[^\d]/g, ''); // '923008455470'

async function openConnection() {
  const { state, saveCreds } = await useMultiFileAuthState('./.whatsmeow');
  const { version } = await fetchLatestBaileysVersion();
  const conn = makeWASocket({ version, logger, auth: state });
  conn.ev.on('creds.update', saveCreds);
  return conn;
}

function waitForOpen(conn, ms = 600000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new Error(
            'Timed out connecting to WhatsApp. The session may be missing or expired - re-run the login workflow.',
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

async function login() {
  const conn = await openConnection();
  let paired = false;

  conn.ev.on('connection.update', ({ status, lastDisconnect }) => {
    if (status === 'open') {
      paired = true;
      console.log('\n*** LINKED SUCCESSFULLY. Saving session... ***');
    }
    if (status === 'close') {
      if (lastDisconnect?.error?.output?.statusCode === 401) {
        console.log('Session logged out (device unlinked?). Run login again.');
      }
    }
  });

  // --- Generate the 12-digit pairing code ---
  console.log('\n');
  console.log('  Generating pairing code...');
  let code;
  try {
    code = await conn.generatePairingCode(phoneDigits);
  } catch (e) {
    console.error('Could not generate pairing code:', e.message);
    console.log('Falling back to QR code (scroll down in the log to find it).');
  }

  if (code) {
    const padded = code.padEnd(44, ' ');
    console.log('\n');
    console.log('  ==============================================');
    console.log('  ***  ENTER THIS CODE ON YOUR PHONE  ***');
    console.log('  ==============================================');
    console.log('  ');
    console.log(`  ${padded}`);
    console.log('  ');
    console.log('  Steps on your phone:');
    console.log('  1. WhatsApp > Settings > Linked devices');
    console.log('  2. Tap "Link a device"');
    console.log('  3. Tap "Link without scanning QR code"');
    console.log('  4. Enter your phone number: 92 300 8455470');
    console.log('  5. Enter the 12-digit code shown above');
    console.log('  ==============================================');
    console.log('  ');
    console.log('  Waiting up to 10 minutes for you to enter the code...');
  } else {
    // Fallback: print QR if pairing code failed
    console.log('  (QR fallback active - watch for QR in the log)');
    conn.ev.on('connection.update', ({ qr }) => {
      if (qr) {
        console.log('\n*** QR CODE (copy the █ blocks into Notepad for a white background) ***');
        console.log(qr);
      }
    });
  }

  // 10-minute wait: 300 x 2s
  for (let i = 0; i < 300 && !paired; i++) {
    if (i % 30 === 0 && i > 0) {
      console.log(`  ... still waiting, ${i * 2}s elapsed (${Math.ceil((300 - i) * 2 / 60)} min left)`);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }

  if (!paired) {
    console.log('\nLOGIN TIMED OUT after 10 minutes. Run this workflow again and enter the code.');
    process.exit(1);
  }
  conn.end();
  console.log('\nLOGIN SAVED OK. You can close this run.');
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
      console.error('WHATSAPP SESSION MISSING OR EXPIRED. Re-run the "WhatsApp Login" workflow.');
      process.exit(2);
    }
  });
  await waitForOpen(conn, 60000);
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
