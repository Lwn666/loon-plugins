/*
 * 星驰API 公益站 —— 密码登录换取 refresh_token（bb1 专用，Xvfb + Chromium）
 *
 * 为什么需要它：站点登录强制 Cloudflare Turnstile，纯 HTTP 过不去；
 * 真窗口 Chromium（Xvfb）实测点一次复选框即可拿到 token。
 *
 * 用法：XC_EMAIL='你的邮箱' PW='你的密码' xvfb-run -a node xc-login.js [email]
 * 输出：stdout 打印 rt_...（一次性轮换，取到后请立刻填进插件参数）
 */

const puppeteer = require(process.env.PT_DIR || (process.env.HOME + '/xc-login/node_modules/puppeteer-core'));
const fs = require('fs');
const path = require('path');

const EMAIL = process.argv[2] || process.env.XC_EMAIL || '';
const PW = process.env.PW || '';
const OUT = process.env.XC_OUT || (process.env.HOME + '/xc-login/rt.txt');
const DEBUG = process.env.XC_DEBUG === '1';

const sleep = ms => new Promise(r => setTimeout(r, ms));
const say = m => { if (DEBUG) console.log('[dbg] ' + m); };

(async () => {
  if (!PW) { console.log('ERR 缺少密码：PW=xxx <cmd>'); process.exit(2); }

  const browser = await puppeteer.launch({
    executablePath: '/usr/bin/chromium',
    headless: false,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-blink-features=AutomationControlled',
           '--lang=zh-CN', '--window-size=1440,950', '--window-position=0,0'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900 });

  try {
    await page.goto('https://api.xingchiapi.com/login', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await sleep(7000);

    // 1. 填表单（真人节奏）
    const emailSel = 'input[type="email"], input[name="email"], input[autocomplete="username"]';
    const pwSel = 'input[type="password"]';
    await page.waitForSelector(emailSel, { timeout: 20000 });
    await page.click(emailSel);
    await page.type(emailSel, EMAIL, { delay: 40 });
    await page.click(pwSel);
    await page.type(pwSel, PW, { delay: 40 });
    say('表单已填');

    // 2. 过 Turnstile
    let cf = null;
    for (const f of page.frames()) if (f.url().includes('challenges.cloudflare.com')) cf = f;
    if (!cf) throw new Error('未找到 Turnstile iframe');
    const el = await cf.frameElement();
    const box = await el.boundingBox();
    await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 20 });
    await sleep(500);
    await page.mouse.click(box.x + 40, box.y + box.height / 2);
    say('已点击验证码');

    let token = '';
    for (let i = 0; i < 12; i++) {
      await sleep(2500);
      token = await page.evaluate(() => {
        const i = document.querySelector('[name="cf-turnstile-response"]');
        return i ? String(i.value || '') : '';
      });
      if (token) break;
    }
    if (!token) throw new Error('Turnstile 未返回 token（可能被判定为机器人，重试或换时段）');
    say('turnstile token ' + token.length + ' 字符');

    // 3. 登录
    await page.evaluate(() => {
      const btns = [...document.querySelectorAll('button')];
      const b = btns.find(x => /登录|Sign in|Login/i.test(x.innerText || ''));
      if (b) b.click();
    });
    say('已点登录');

    // 4. 等 localStorage 出现 token
    let rt = '';
    for (let i = 0; i < 15; i++) {
      await sleep(2000);
      const s = await page.evaluate(() => ({
        rt: localStorage.getItem('refresh_token') || '',
        at: localStorage.getItem('auth_token') || '',
        err: document.body.innerText.slice(0, 200).replace(/\n+/g, ' | '),
      }));
      if (s.rt) { rt = s.rt; break; }
      if (/验证码|turnstile|错误|失败|incorrect|invalid/i.test(s.err) && i > 3) say('页面提示: ' + s.err.slice(0, 80));
    }
    if (!rt) throw new Error('登录后未拿到 refresh_token（可能密码错误/触发了二次验证）');

    fs.mkdirSync(path.dirname(OUT), { recursive: true });
    fs.writeFileSync(OUT, rt, { mode: 0o600 });
    console.log(rt);
    say('已写入 ' + OUT);
  } catch (e) {
    console.log('ERR ' + e.message);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
})();
