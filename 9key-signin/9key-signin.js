/*!
 * 9key-signin.js — Loon cron 脚本（9key.cc 每日签到）
 *
 * 接口（2026-12-31 抓包实测）：
 *   状态   GET  /api/free-token/checkin          → data.checked_today / streak / month_days / enabled / welfare_suspended …
 *   滑块题 GET  /api/captcha/challenge?scene=checkin → data.method=slider，data.slider={id,image(dataURL PNG),piece(dataURL PNG),y,width,height,piece_size,expires_in}
 *   签到   POST /api/free-token/checkin          body {"slider":{"captcha_id":"…","x":123.4,"track":[{"x":0,"y":0,"t":0},…]}}
 *          成功 success:true + data（与状态同形）；已签 {"success":false,"message":"今天已经打过卡了"}
 *          滑块不对 {"success":false,"message":"拼图未对准，请重试","data":{"captcha_error":"mismatch","captcha_method":"slider"}}
 *   认证   Authorization: Bearer <JWT>（站点 localStorage 的 auth-token，iat→exp 7 天）
 *          由 9key-capture.js 打开站点时自动捕获，存本机。
 *   登录   GET  /api/captcha/challenge?scene=login → 滑块题（与签到同形）
 *          POST /api/auth/login  body {account,password,remember,slider:{captcha_id,x,track}}
 *          → success:true + data.token（JWT，7 天）；data.require_2fa=true 则需二次验证
 *          账号密码存本机 9key_creds（每行：邮箱 密码 [uid]），令牌失效时自动重新登录续期。
 *
 * 流程：读凭证 → 查状态（已签则结束）→ 未签/令牌失效则取滑块题
 *       → 纯 JS 解 PNG + 找缺口 x → 生成拖动轨迹 → POST 签到（或登录换新令牌）→ 推送。
 * 滑块：背景图缺口偏暗，用拼块 alpha 形状做掩膜，在背景图上滑窗求亮度最小处即缺口左边缘 x。
 * 幂等：签到按自然日唯一，重复提交只会返回「今天已经打过卡了」。
 * 网络：$httpClient 报错或 status 0 时自动重试 2 次（间隔 0.6s/1.2s）。
 */
(function () {
  'use strict';

  var TITLE = '9key 签到';
  var BASE = 'https://9key.cc';
  var TIMEOUT = 15000;                 // $httpClient timeout 单位毫秒
  var K_TOKEN = '9key_at';               // 旧版单账号 key（兼容）
  var K_ACCOUNTS = '9key_accounts';      // 多账号：每行一个 JWT
  var K_CREDS = '9key_creds';            // 账号密码：每行「邮箱 密码 [uid]」
  var K_LAST = '9key_last_ok';
  var UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1';

  /* ---------- 参数 ---------- */
  var P = null;
  try {
    if (typeof $argument === 'object' && $argument) P = $argument;
    else if (typeof $argument === 'string' && $argument) { try { P = JSON.parse($argument); } catch (e) { P = null; } }
  } catch (e) { P = null; }
  if (!P) P = {};
  var POS = ['TOKEN', 'CREDS', 'DEBUG'];         // 与 .plugin 里 script 参数顺序一致

  function arg(k) {
    if (P && typeof P === 'object') {
      if (Object.prototype.toString.call(P) === '[object Array]') {
        var i = POS.indexOf(k);
        if (i >= 0 && P[i] !== undefined && P[i] !== null && String(P[i]) !== '') return String(P[i]).trim();
      } else if (P[k] !== undefined && P[k] !== null && String(P[k]) !== '') {
        return String(P[k]).trim();
      }
    }
    try { return String($persistentStore.read(k) || '').trim(); } catch (e) { return ''; }
  }
  function flag(k) { return /^(true|1|on|yes)$/i.test(arg(k)); }
  var DEBUG = flag('DEBUG');
  function log(s) { console.log('[9key] ' + s); }

  /* ---------- 存储 ---------- */
  function readStore(k) { try { var v = $persistentStore.read(k); return v ? String(v) : ''; } catch (e) { return ''; } }
  function writeStore(k, v) { try { $persistentStore.write(String(v), k); return true; } catch (e) { return false; } }

  /* ---------- 响应体归一化 ---------- */
  function toStr(b) {
    if (b == null) return '';
    if (typeof b === 'string') return b;
    var arr = null;
    if (b instanceof ArrayBuffer) arr = Array.prototype.slice.call(new Uint8Array(b));
    else if (typeof b === 'object' && typeof b.length === 'number') arr = Array.prototype.slice.call(b);
    else if (typeof b === 'object') {
      var ks = Object.keys(b).filter(function (x) { return /^\d+$/.test(x); }).map(Number).sort(function (a, c) { return a - c; });
      if (ks.length) arr = ks.map(function (i) { return b[i]; });
    }
    if (!arr) return String(b);
    var s = '';
    for (var i = 0; i < arr.length; i++) { var n = arr[i] & 0xff; if (n >= 32 || n === 9 || n === 10 || n === 13) s += String.fromCharCode(n); }
    return s;
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function todayStr(d) {
    d = d || new Date();
    var m = d.getMonth() + 1, day = d.getDate();
    return d.getFullYear() + '-' + (m < 10 ? '0' + m : m) + '-' + (day < 10 ? '0' + day : day);
  }

  /* ---------- HTTP（单次请求） ---------- */
  function httpOnce(method, path, body, token) {
    return new Promise(function (resolve) {
      var headers = { accept: 'application/json', 'x-lang': 'zh-CN', referer: BASE + '/', origin: BASE, 'user-agent': UA };
      if (token) headers.authorization = 'Bearer ' + token;
      var opts = { url: BASE + path, headers: headers, timeout: TIMEOUT, insecure: true };
      if (body !== undefined && body !== null) { headers['content-type'] = 'application/json'; opts.body = JSON.stringify(body); }
      var cb = function (err, resp, data) {
        var st = (resp && resp.status) ? resp.status : 0;
        var text = toStr(data);
        var j = null;
        try { j = JSON.parse(text); } catch (e) {}
        resolve({ err: err ? String(err) : '', status: st, json: j, text: text });
      };
      if (method === 'POST') $httpClient.post(opts, cb); else $httpClient.get(opts, cb);
    });
  }

  /* ---------- HTTP（网络异常自动重试：err 或 status 0，最多 retries 次，退避 0.6s/1.2s） ---------- */
  async function http(method, path, body, token, retries) {
    var n = (retries === undefined) ? 2 : retries;
    var last = null;
    for (var i = 0; i <= n; i++) {
      last = await httpOnce(method, path, body, token);
      var netErr = !!last.err || last.status === 0;
      if (!netErr) return last;
      if (i < n) {
        log('网络异常，重试 ' + (i + 1) + '/' + n + '：' + (last.err || ('HTTP ' + last.status)) + ' ' + path);
        await sleep(600 * (i + 1));
      }
    }
    return last;
  }

  /* ---------- base64 / JWT ---------- */
  function b64ToU8(s) {
    var A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    var T = new Int16Array(256);
    for (var i = 0; i < 256; i++) T[i] = -1;
    for (var j = 0; j < 64; j++) T[A.charCodeAt(j)] = j;
    var out = [], buf = 0, bits = 0;
    for (var k = 0; k < s.length; k++) {
      var c = s.charCodeAt(k);
      if (c === 61) break;
      var v = c < 256 ? T[c] : -1;
      if (v < 0) continue;
      buf = (buf << 6) | v; bits += 6;
      if (bits >= 8) { bits -= 8; out.push((buf >> bits) & 255); }
    }
    return new Uint8Array(out);
  }
  function b64UrlStr(s) {
    var b = b64ToU8(String(s).replace(/-/g, '+').replace(/_/g, '/'));
    var str = '';
    for (var i = 0; i < b.length; i++) str += String.fromCharCode(b[i]);
    try { return decodeURIComponent(escape(str)); } catch (e) { return str; }
  }
  function jwtInfo(token) {
    try {
      var parts = String(token).split('.');
      if (parts.length !== 3) return null;
      return JSON.parse(b64UrlStr(parts[1]));
    } catch (e) { return null; }
  }

  /* ---------- 纯 JS PNG 解码（8-bit RGB/RGBA 非隔行）+ inflate ---------- */
  function inflateZlib(u8, outLen) {
    var pos = 2;
    if (u8.length < 6) throw new Error('zlib too short');
    if ((u8[0] & 15) !== 8) throw new Error('not deflate');
    if (u8[1] & 0x20) pos += 4;
    var out = new Uint8Array(outLen), op = 0;
    var bitBuf = 0, bitCnt = 0;
    function bits(n) {
      while (bitCnt < n) { bitBuf |= (u8[pos++] & 255) << bitCnt; bitCnt += 8; }
      var v = bitBuf & ((1 << n) - 1);
      bitBuf >>>= n; bitCnt -= n;
      return v;
    }
    function buildHuff(lengths, n) {
      var counts = new Array(16), i;
      for (i = 0; i < 16; i++) counts[i] = 0;
      for (i = 0; i < n; i++) counts[lengths[i]]++;
      counts[0] = 0;
      var next = new Array(16), code = 0;
      for (var b = 1; b <= 15; b++) { code = (code + counts[b - 1]) << 1; next[b] = code; }
      var map = {};
      for (i = 0; i < n; i++) {
        var l = lengths[i];
        if (l) { map[(l << 16) | next[l]] = i; next[l]++; }
      }
      return map;
    }
    function dec(h) {
      var code = 0;
      for (var len = 1; len <= 15; len++) {
        code = (code << 1) | bits(1);
        var s = h[(len << 16) | code];
        if (s !== undefined) return s;
      }
      throw new Error('bad huffman');
    }
    var LB = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
    var LE = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
    var DB = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
    var DE = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
    var CLO = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];
    var final = 0;
    while (!final) {
      final = bits(1);
      var type = bits(2);
      if (type === 0) {
        bitBuf = 0; bitCnt = 0;
        var len = u8[pos] | (u8[pos + 1] << 8); pos += 4;
        for (var i = 0; i < len; i++) out[op++] = u8[pos++];
      } else if (type === 1 || type === 2) {
        var lh, dh;
        if (type === 1) {
          var ll = [], i2;
          for (i2 = 0; i2 < 144; i2++) ll[i2] = 8;
          for (; i2 < 256; i2++) ll[i2] = 9;
          for (; i2 < 280; i2++) ll[i2] = 7;
          for (; i2 < 288; i2++) ll[i2] = 8;
          var dl = []; for (i2 = 0; i2 < 32; i2++) dl[i2] = 5;
          lh = buildHuff(ll, 288); dh = buildHuff(dl, 32);
        } else {
          var hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
          var cl = [], i3;
          for (i3 = 0; i3 < 19; i3++) cl[i3] = 0;
          for (i3 = 0; i3 < hclen; i3++) cl[CLO[i3]] = bits(3);
          var ch = buildHuff(cl, 19);
          var lens = [], i4 = 0;
          while (i4 < hlit + hdist) {
            var s = dec(ch);
            if (s < 16) lens[i4++] = s;
            else if (s === 16) { var r = 3 + bits(2), pv = lens[i4 - 1]; while (r-- > 0) lens[i4++] = pv; }
            else if (s === 17) { var r17 = 3 + bits(3); while (r17-- > 0) lens[i4++] = 0; }
            else { var r18 = 11 + bits(7); while (r18-- > 0) lens[i4++] = 0; }
          }
          lh = buildHuff(lens.slice(0, hlit), hlit);
          dh = buildHuff(lens.slice(hlit), hdist);
        }
        for (;;) {
          var sym = dec(lh);
          if (sym < 256) out[op++] = sym;
          else if (sym === 256) break;
          else {
            var li = sym - 257;
            var length = LB[li] + bits(LE[li]);
            var ds = dec(dh);
            var dist = DB[ds] + bits(DE[ds]);
            for (var c = 0; c < length; c++) { out[op] = out[op - dist]; op++; }
          }
        }
      } else throw new Error('bad block type');
    }
    return out.subarray(0, op);
  }

  function paeth(a, b, c) {
    var p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    if (pa <= pb && pa <= pc) return a;
    if (pb <= pc) return b;
    return c;
  }

  function decodePng(u8) {
    if (u8[0] !== 137 || u8[1] !== 80 || u8[2] !== 78 || u8[3] !== 71) throw new Error('not png');
    var pos = 8, w = 0, h = 0, bd = 0, ct = 0, il = 0, idat = [], total = 0;
    while (pos + 8 <= u8.length) {
      var len = ((u8[pos] << 24) | (u8[pos + 1] << 16) | (u8[pos + 2] << 8) | u8[pos + 3]) >>> 0;
      var t0 = u8[pos + 4], t1 = u8[pos + 5], t2 = u8[pos + 6], t3 = u8[pos + 7];
      var d = pos + 8;
      if (t0 === 73 && t1 === 72 && t2 === 68 && t3 === 82) {
        w = ((u8[d] << 24) | (u8[d + 1] << 16) | (u8[d + 2] << 8) | u8[d + 3]) >>> 0;
        h = ((u8[d + 4] << 24) | (u8[d + 5] << 16) | (u8[d + 6] << 8) | u8[d + 7]) >>> 0;
        bd = u8[d + 8]; ct = u8[d + 9]; il = u8[d + 12];
      } else if (t0 === 73 && t1 === 68 && t2 === 65 && t3 === 84) {
        idat.push(u8.subarray(d, d + len)); total += len;
      } else if (t0 === 73 && t1 === 69 && t2 === 78 && t3 === 68) break;
      pos = d + len + 4;
    }
    if (bd !== 8 || il !== 0) throw new Error('unsupported png');
    var ch = ct === 2 ? 3 : ct === 6 ? 4 : ct === 0 ? 1 : ct === 4 ? 2 : -1;
    if (ch < 0) throw new Error('unsupported colortype ' + ct);
    var z = new Uint8Array(total), zp = 0;
    for (var i = 0; i < idat.length; i++) { z.set(idat[i], zp); zp += idat[i].length; }
    var stride = w * ch;
    var raw = inflateZlib(z, h * (1 + stride));
    var out = new Uint8Array(h * stride);
    for (var y = 0; y < h; y++) {
      var ft = raw[y * (1 + stride)];
      var rs = y * (1 + stride) + 1, os = y * stride, ps = (y - 1) * stride;
      for (var x = 0; x < stride; x++) {
        var v = raw[rs + x];
        var a = x >= ch ? out[os + x - ch] : 0;
        var b = y > 0 ? out[ps + x] : 0;
        var c = (x >= ch && y > 0) ? out[ps + x - ch] : 0;
        if (ft === 1) v += a; else if (ft === 2) v += b; else if (ft === 3) v += (a + b) >> 1; else if (ft === 4) v += paeth(a, b, c);
        out[os + x] = v & 255;
      }
    }
    return { width: w, height: h, channels: ch, data: out };
  }

  /* 在背景图中找与拼块 alpha 形状最吻合的缺口（缺口偏暗 → 亮度最小） */
  function findGapX(bg, pc, py, ps) {
    var mask = [], x, y;
    var pw = pc.width, ph = pc.height, pch = pc.channels;
    for (y = 0; y < ph; y++) for (x = 0; x < pw; x++) {
      if (pch === 4 ? pc.data[(y * pw + x) * 4 + 3] > 200 : true) mask.push([x, y]);
    }
    if (!mask.length) return -1;
    var W = bg.width, H = bg.height, bch = bg.channels;
    var best = -1, bestScore = Infinity;
    for (var cx = 0; cx <= W - ps; cx++) {
      var s = 0;
      for (var i = 0; i < mask.length; i++) {
        var my = py + mask[i][1];
        if (my >= H) continue;
        var k = (my * W + cx + mask[i][0]) * bch;
        s += bg.data[k] + bg.data[k + 1] + bg.data[k + 2];
      }
      if (s < bestScore) { bestScore = s; best = cx; }
    }
    return best;
  }

  function solveSlider(sl) {
    try {
      var bg = decodePng(b64ToU8(String(sl.image).split(',')[1]));
      var pc = decodePng(b64ToU8(String(sl.piece).split(',')[1]));
      var py = typeof sl.y === 'number' ? sl.y : 0;
      var ps = sl.piece_size || pc.width;
      return findGapX(bg, pc, py, ps);
    } catch (e) {
      log('solve error: ' + e);
      return -1;
    }
  }

  /* 人类拖动轨迹：ease-out 三次方 + 轻微抖动 */
  function makeTrack(x) {
    var track = [{ x: 0, y: 0, t: 0 }];
    var steps = 26 + Math.floor(Math.random() * 8);
    var dur = 620 + Math.floor(Math.random() * 420);
    for (var i = 1; i < steps; i++) {
      var p = i / (steps - 1);
      var e = 1 - Math.pow(1 - p, 3);
      var xx = Math.round((x * e + (Math.random() * 2 - 1) * 0.6) * 10) / 10;
      if (xx < 0) xx = 0;
      if (xx > x) xx = x;
      track.push({ x: xx, y: Math.round(Math.random() * 3 - 1.5), t: Math.round(dur * p) });
    }
    track.push({ x: Math.round(x * 10) / 10, y: 0, t: dur + Math.floor(Math.random() * 40) });
    return track;
  }

  /* ---------- 通知 ---------- */
  function notify(sub, msg) {
    $notification.post(TITLE, sub, msg || '');
    console.log(TITLE + ' | ' + sub + ' | ' + msg);
  }

  /* ---------- 账号密码 & 自动登录 ---------- */
  function loadCreds() {
    var list = [], seen = {};
    function addLines(text) {
      String(text || '').split(/\n|\\n/).forEach(function (line) {
        line = String(line || '').trim();
        if (!line || line.charAt(0) === '#') return;
        var p = line.split(/\s+/);
        if (p.length < 2) return;
        var key = p[0].toLowerCase();
        if (seen[key]) return;
        seen[key] = 1;
        list.push({ email: p[0], password: p[1], uid: p[2] || '' });
      });
    }
    addLines(arg('CREDS'));        // 插件参数「账号密码」（可选，优先生效）
    addLines(readStore(K_CREDS));  // 本机存储
    return list;
  }
  function saveCreds(list) {
    var lines = (list || []).map(function (c) {
      return c.email + ' ' + c.password + (c.uid ? ' ' + c.uid : '');
    });
    writeStore(K_CREDS, lines.join('\n'));
  }

  /* 账号密码换新 JWT（登录滑块与签到同款解法）；成功则写回存储供后续复用 */
  async function loginByPassword(email, password) {
    var lastMsg = '';
    for (var i = 0; i < 3; i++) {
      var ch = await http('GET', '/api/captcha/challenge?scene=login', null, null);
      if (ch.err) { lastMsg = '网络错误：' + ch.err; await sleep(500); continue; }
      var cj = ch.json && ch.json.data;
      if (!cj || !cj.method) { lastMsg = '登录验证码加载失败（HTTP ' + ch.status + '）'; await sleep(500); continue; }
      if (cj.method !== 'slider' || !cj.slider) return { fail: true, msg: '登录改用 ' + cj.method + ' 验证' };
      var sl = cj.slider;
      var x = solveSlider(sl);
      log('登录滑块 x=' + x + ' id=' + sl.id);
      if (x < 0) { lastMsg = '滑块识别失败'; await sleep(400); continue; }
      var body = {
        account: email,
        password: password,
        remember: true,
        slider: { captcha_id: sl.id, x: Math.round(x * 10) / 10, track: makeTrack(x) }
      };
      var res = await http('POST', '/api/auth/login', body, null);
      if (res.err) { lastMsg = '网络错误：' + res.err; await sleep(500); continue; }
      var j = res.json || {};
      if (j.success) {
        var d = j.data || {};
        if (d.require_2fa) return { twofa: true };
        var tok = d.token || j.token || '';
        if (!tok) return { fail: true, msg: '登录响应无 token' };
        return { ok: true, token: tok };
      }
      var msg = String(j.message || ('HTTP ' + res.status));
      lastMsg = msg;
      var ce = j.data && j.data.captcha_error;
      if (!ce) return { fail: true, msg: msg };
      log('登录验证被拒: ' + ce + ' / ' + msg);
      await sleep(450 + Math.floor(Math.random() * 400));
    }
    return { fail: true, msg: lastMsg };
  }

  /* 登录成功后写回：K_ACCOUNTS 按 uid 覆盖，并把 uid 补进 9key_creds */
  function saveLoginToken(acc, token) {
    var info = jwtInfo(token) || {};
    var uid = info.uid ? String(info.uid) : '';
    var lines = readStore(K_ACCOUNTS).split('\n').filter(function (t) { return String(t || '').trim(); });
    var out = [], replaced = false;
    lines.forEach(function (t) {
      t = t.trim();
      var q = jwtInfo(t);
      var id = q && q.uid ? String(q.uid) : '';
      if (uid && id === uid) { out.push(token); replaced = true; } else if (t !== token) out.push(t);
    });
    if (!replaced) out.push(token);
    writeStore(K_ACCOUNTS, out.join('\n'));
    writeStore(K_TOKEN, token);
    if (uid) {
      acc.uid = uid;
      if (acc.email) {
        var creds = loadCreds(), changed = false;
        creds.forEach(function (c) {
          if (c.email === acc.email && c.uid !== uid) { c.uid = uid; changed = true; }
        });
        if (changed) saveCreds(creds);
      }
    }
    return uid;
  }

  /* ---------- 签到尝试 ---------- */
  async function attempt(token) {
    var lastMsg = '';
    for (var i = 0; i < 3; i++) {
      var ch = await http('GET', '/api/captcha/challenge?scene=checkin', null, token);
      if (ch.status === 401) return { auth: true };
      var cj = ch.json && ch.json.data;
      if (!cj || !cj.method) { lastMsg = '验证码加载失败（HTTP ' + ch.status + '）'; await sleep(600); continue; }
      var body = {};
      if (cj.method === 'slider' && cj.slider) {
        var sl = cj.slider;
        var x = solveSlider(sl);
        log('slider x=' + x + ' y=' + sl.y + ' ps=' + sl.piece_size + ' id=' + sl.id);
        if (x < 0) { lastMsg = '滑块识别失败'; await sleep(400); continue; }
        body = { slider: { captcha_id: sl.id, x: Math.round(x * 10) / 10, track: makeTrack(x) } };
      } else if (cj.method !== 'off') {
        return { manual: true, method: cj.method };
      }
      var res = await http('POST', '/api/free-token/checkin', body, token);
      if (res.status === 401) return { auth: true };
      var j = res.json || {};
      if (j.success) return { ok: true, data: j.data || {} };
      var msg = String(j.message || ('HTTP ' + res.status));
      lastMsg = msg;
      if (/已经打过卡|已签到|already/i.test(msg)) return { already: true, msg: msg };
      var ce = j.data && j.data.captcha_error;
      if (!ce) break;
      log('captcha rejected: ' + ce + ' / ' + msg);
      await sleep(350 + Math.floor(Math.random() * 350));
    }
    return { fail: true, msg: lastMsg };
  }

  /* ---------- 账号列表（多账号）：密码账号优先匹配已有令牌 ---------- */
  function loadAccounts() {
    var tokens = [], seenTok = {};
    function add(tok) {
      tok = String(tok || '').trim();
      if (!tok || tok.length < 40 || tok.split('.').length !== 3) return;
      var p = jwtInfo(tok);
      var uid = p && p.uid ? String(p.uid) : '';
      var key = uid ? ('uid:' + uid) : ('tok:' + tok.slice(-12));
      if (seenTok[key]) return;
      seenTok[key] = 1;
      tokens.push({ token: tok, uid: uid });
    }
    String(arg('TOKEN') || '').split(/\n|\\n/).forEach(add);   // 手动令牌（可选）
    readStore(K_ACCOUNTS).split('\n').forEach(add);            // 自动捕获 / 登录保存的令牌
    if (!tokens.length) add(readStore(K_TOKEN));               // 兼容旧版单账号

    var tokByUid = {};
    tokens.forEach(function (t) { if (t.uid) tokByUid[t.uid] = t.token; });

    var list = [], seen = {};
    loadCreds().forEach(function (c) {
      var key = c.uid ? ('uid:' + c.uid) : ('mail:' + c.email);
      if (seen[key]) return;
      seen[key] = 1;
      list.push({
        email: c.email, password: c.password, uid: c.uid,
        token: c.uid ? (tokByUid[c.uid] || '') : ''
      });
    });
    tokens.forEach(function (t) {
      var key = t.uid ? ('uid:' + t.uid) : ('tok:' + t.token.slice(-12));
      if (seen[key]) return;
      seen[key] = 1;
      list.push({ token: t.token, uid: t.uid });
    });
    return list;
  }

  /* ---------- 单账号签到 ---------- */
  async function statusOrSign(acc) {
    var token = acc.token;
    var st = await http('GET', '/api/free-token/checkin', null, token);
    if (st.err) return { ok: false, net: st.err };
    if (st.status === 401) return { ok: false, auth: true };
    var sj = st.json;
    if (!sj || !sj.success) {
      var sm = (sj && sj.message) || ('HTTP ' + st.status);
      if (/请先登录|未登录|登录/i.test(sm)) return { ok: false, auth: true };
      return { ok: false, msg: sm };
    }
    var d = sj.data || {};
    if (d.enabled === false) return { ok: false, disabled: true };
    if (d.welfare_suspended) return { ok: false, suspended: true };
    if (d.checked_today) return { ok: true, already: true, streak: d.streak || 0, monthDays: d.month_days || 0 };

    var r = await attempt(token);
    if (r.ok) {
      var d2 = r.data || {};
      if (d2.streak === undefined || d2.streak === null) {
        var s2 = await http('GET', '/api/free-token/checkin', null, token);
        if (s2.json && s2.json.success && s2.json.data) d2 = s2.json.data;
      }
      return { ok: true, streak: d2.streak || 0, monthDays: d2.month_days || 0 };
    }
    if (r.already) return { ok: true, already: true, streak: 0, monthDays: 0, msg: r.msg };
    if (r.auth) return { ok: false, auth: true };
    if (r.manual) return { ok: false, manual: true, method: r.method };
    return { ok: false, msg: r.msg || '未知错误' };
  }

  /* 令牌缺失/过期/被拒 → 有密码就自动登录换新 JWT 再签 */
  async function signOne(acc) {
    var info = acc.token ? jwtInfo(acc.token) : null;
    var tokenDead = !acc.token || !!(info && info.exp && info.exp * 1000 < Date.now());
    if (!tokenDead) {
      if (DEBUG) log('token ok, exp=' + (info && info.exp ? new Date(info.exp * 1000).toISOString() : '?'));
      var r0 = await statusOrSign(acc);
      if (!r0.auth) return r0;
      if (!acc.password) return r0;
      log('令牌已失效，改用账号密码登录 uid=' + (acc.uid || '?'));
    }
    if (!acc.password) return { ok: false, expired: true };
    var lr = await loginByPassword(acc.email, acc.password);
    if (!lr.ok) {
      if (lr.twofa) return { ok: false, twofa: true };
      return { ok: false, loginFail: true, msg: lr.msg || '登录失败' };
    }
    saveLoginToken(acc, lr.token);
    acc.token = lr.token;
    log('账号密码登录成功 uid=' + (acc.uid || '?') + '（令牌已更新）');
    var r = await statusOrSign(acc);
    if (r.auth) return { ok: false, auth: true };
    return r;
  }

  function detail(r) {
    if (r.ok) {
      var t = '';
      if (r.streak || r.monthDays) t = '连续 ' + (r.streak || 0) + ' 天' + (r.monthDays ? '，本月 ' + r.monthDays + ' 天' : '');
      return t || (r.msg || '已完成');
    }
    if (r.expired) return '请打开 9key.cc 重新登录（未配置账号密码）';
    if (r.auth) return '请打开 9key.cc 重新登录';
    if (r.twofa) return '登录需要两步验证，请手动登录一次 9key.cc';
    if (r.loginFail) return '自动登录失败：' + (r.msg || '未知错误');
    if (r.manual) return '站点改用 ' + r.method + ' 验证，请打开 9key.cc 手动签到';
    if (r.net) return '网络错误：' + r.net;
    if (r.disabled) return '站点未开启签到';
    if (r.suspended) return '站点福利暂停中';
    return r.msg || '未知错误';
  }

  /* ---------- 汇总推送 ---------- */
  function report(results) {
    var total = results.length;
    var okList = results.filter(function (r) { return r.ok; });
    var newList = results.filter(function (r) { return r.ok && !r.already; });
    var failList = results.filter(function (r) { return !r.ok; });

    var sub;
    if (!failList.length) {
      sub = (newList.length ? '✅ 签到成功' : '✅ 今日已签到') + (total > 1 ? ' · ' + total + '/' + total : '');
    } else if (total === 1) {
      var r0 = failList[0];
      if (r0.expired || r0.auth) sub = '🔑 登录已失效';
      else if (r0.twofa) sub = '⚠️ 需要两步验证';
      else if (r0.loginFail) sub = '❌ 自动登录失败';
      else if (r0.manual) sub = '⚠️ 需要人工验证';
      else if (r0.net) sub = '⚠️ 查询状态失败';
      else if (r0.disabled || r0.suspended) sub = '⏸ 签到不可用';
      else sub = '❌ 签到失败';
    } else {
      sub = (okList.length ? '⚠️ ' : '❌ ') + okList.length + '/' + total + ' 成功';
    }

    var body;
    if (total === 1) {
      body = detail(results[0]);
    } else {
      body = results.map(function (r, i) {
        var label = r.uid ? ('账号 ' + r.uid) : ('账号 ' + (i + 1));
        var line = r.ok ? ((r.already ? '✅ 今日已签到' : '✅ 签到成功') + (detail(r) ? ' · ' + detail(r) : '')) : ('❌ ' + detail(r));
        return label + '\n' + line;
      }).join('\n\n');
    }

    if (newList.length) writeStore(K_LAST, todayStr());
    notify(sub, body);
  }

  /* ---------- 主流程 ---------- */
  async function main() {
    var accounts = loadAccounts();
    if (!accounts.length) {
      notify('❌ 未捕获登录凭证', '请用 Safari 打开 9key.cc 登录一次，插件会自动捕获登录令牌');
      return;
    }
    log('开始签到 · ' + accounts.length + ' 个账号');
    var results = [];
    for (var i = 0; i < accounts.length; i++) {
      var acc = accounts[i];
      var r;
      try { r = await signOne(acc); } catch (e) { r = { ok: false, msg: String(e) }; }
      r.uid = acc.uid;
      results.push(r);
      log((acc.uid ? 'uid ' + acc.uid : 'token') + ' -> ' + (r.ok ? (r.already ? '今日已签到' : '签到成功') : ('失败：' + detail(r))));
      if (i < accounts.length - 1) await sleep(900);
    }
    report(results);
  }

  (async function () {
    try { await main(); } catch (e) { console.log('[9key] error: ' + e + ' ' + (e && e.stack)); }
    try { $done(); } catch (e) {}
  })();
})();
