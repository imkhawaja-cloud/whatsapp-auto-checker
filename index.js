import { TARGET_NUMBER, CHECKS, REPORT_EVERYTHING, WEEKLY_HEALTH_CHECK } from './config.js';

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
    '=== Auto check report ===',
    new Date().toUTCString(),
    down.length === 0
      ? `All ${results.length} checks PASSED`
      : `${down.length} of ${results.length} checks FAILED:`,
  ];
  for (const r of results) {
    lines.push(`${r.ok ? '[OK]' : '[!!]'} ${r.name}${r.detail ? ' - ' + r.detail : ''}`);
  }
  return { message: lines.join('\n').slice(0, 500), failed: down.length > 0 };
}

async function sendWhatsApp(message, phoneId, token) {
  const to = TARGET_NUMBER.replace(/[^\d]/g, '');
  const res = await fetch(
    `https://graph.facebook.com/v23.0/${phoneId}/messages`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        to,
        type: 'text',
        text: { body: message },
      }),
    },
  );
  const data = await res.json();
  if (data.messages && data.messages.length > 0) {
    console.log('REPORT SENT to', TARGET_NUMBER, '(via Meta WhatsApp Cloud API, free)');
    return true;
  }
  console.error('Meta API error:', JSON.stringify(data));
  return false;
}

(async () => {
  const phoneId = process.env.META_PHONE_NUMBER_ID;
  const token = process.env.META_ACCESS_TOKEN;
  if (!phoneId || !token) {
    console.error('Missing META_ACCESS_TOKEN or META_PHONE_NUMBER_ID secrets.');
    process.exit(2);
  }

  const { message, failed } = await runChecks();
  console.log(message);

  const day = new Date().getUTCDay();
  const shouldSend = REPORT_EVERYTHING || failed || (WEEKLY_HEALTH_CHECK && day === 1);

  if (!shouldSend) {
    console.log('All checks passed and REPORT_EVERYTHING is off - no message sent.');
    process.exit(0);
  }

  await sendWhatsApp(message, phoneId, token);
})();
