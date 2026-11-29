# Playwright & Live Stack Audit Helper

Use this checklist and minimal harness pattern when running real-browser verification against `http://localhost:5173` and `http://localhost:4000`:

## 1. Pre-Flight Check
```powershell
curl.exe -s http://localhost:4000/api/v1/health
curl.exe -s -o NUL -w "%{http_code}" http://localhost:5173
```

## 2. Standard Playwright Telemetry Listeners
```js
const errors = [];
page.on('pageerror', (err) => errors.push(`PAGEERROR: ${err.message}`));
page.on('console', (msg) => {
  if (msg.type() === 'error') errors.push(`CONSOLE_ERROR: ${msg.text()}`);
});
page.on('response', (res) => {
  if (res.status() >= 500) errors.push(`HTTP_${res.status()}: ${res.url()}`);
});
```

## 3. Rule #7 Assertions
```js
const box = await locator.boundingBox();
if (!box || box.width <= 0 || box.height <= 0) {
  throw new Error('Element not visibly rendered in DOM');
}
await page.reload({ waitUntil: 'networkidle' });
await locator.waitFor({ state: 'visible' });
```

## 4. FFprobe Media Verification
```powershell
ffprobe -v quiet -print_format json -show_format -show_streams <local-or-downloaded-file>
```
Verify `format.duration > 0` and expected `video`/`audio` streams exist.
