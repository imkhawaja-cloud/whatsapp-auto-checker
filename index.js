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

async function getAppToken(appId, appSecret) {
  const res = await fetch(
    `https://graph.facebook.com/v23.0/oauth/access_token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: appId,
        client_secret: appSecret,
        grant_type: 'client_credentials',
      }),
    },
  );
  const data = await res.json();
  if (data.error) throw new Error('Token error: ' + JSON.stringify(data.error));
  if (!data.access_token) throw new Error('No token in response: ' + JSON.stringify(data));
  return data.access_token;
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
  if (data.messages && data.messages[0] && data.messages[0].id) {
    console.log('REPORT SENT to ' + TARGET_NUMBER + ' (wamid: ' + data.messages[0].id + ')');
    return true;
  }
  console.error('Meta API response:', JSON.stringify(data, null, 2));
  return false;
}

(async () => {
  const phoneId = process.env.META_PHONE_NUMBER_ID;
  const appId = process.env.META_APP_ID;
  const appSecret = process.env.META_APP_SECRET;
  if (!phoneId || !appId || !appSecret) {
    console.error('Missing META_APP_ID, META_APP_SECRET, or META_PHONE_NUMBER_ID.');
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

  const token = await getAppToken(appId, appSecret);
  console.log('Generated fresh app token.');
  await sendWhatsApp(message, phoneId, token);
})();
