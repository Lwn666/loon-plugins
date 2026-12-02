
/**
 * 中国移动 — APP 登录参数捕获（http-request，requires_body=true）
 * 拦截 client.app.coc.10086.cn 的 uamonekeylogin/autoLogin，
 * 把加密 body 用 AES-128-CBC 解出设备参数存本地，供定时脚本"换票"用。
 * 只需在已登录的 APP 里触发一次登录（下拉刷新/切账号/重开APP），即可长期免开 APP。
 */
var KEY_PARAMS = "cmcc_auth_params";
var KEY_URL = "cmcc_auth_url";
var KEY_QEN = "cmcc_auth_qen";
var KEY_TIME = "cmcc_auth_time";
var TAG = "[移动参数捕获]";
var KEYS = {
  "2":  ["bAIgvwAuA4tbDr9d", "9791027341711819"],
  "12": ["V0dSUFZtS1NWRnJa", "UkdWMVpWTVVWaGVq"],
  "14": ["tVkdaRWRY0ZkV1Vr", "VjFSQ1ZtVkQxRTlQ"]
};
function log(m){console.log(TAG+" "+m);}
function read(k){try{var v=$persistentStore.read(k);return v?String(v):"";}catch(e){return "";}}
function write(k,v){try{$persistentStore.write(String(v),k);return true;}catch(e){return false;}}
function hget(h,name){if(!h)return"";var w=String(name).toLowerCase();for(var k in h){if(String(k).toLowerCase()===w){var v=h[k];if(Object.prototype.toString.call(v)==="[object Array]")v=v[0];return v==null?"":String(v);}}return"";}
function bodyStr(b){if(typeof b==="string")return b;if(b&&typeof b.length==="number"){var s="";for(var i=0;i<b.length;i++)s+=String.fromCharCode(b[i]);return s;}return String(b||"");}
function atobBytes(s){var B="ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";s=String(s).replace(/[^A-Za-z0-9+/=]/g,"").replace(/=+$/,"");var o=[];for(var i=0;i<s.length;i+=4){var a=B.indexOf(s.charAt(i)),b=B.indexOf(s.charAt(i+1)),c=B.indexOf(s.charAt(i+2)),d=B.indexOf(s.charAt(i+3)),n=(a<<18)|(b<<12)|((c>=0?c:0)<<6)|(d>=0?d:0);o.push((n>>16)&255);if(i+2<s.length)o.push((n>>8)&255);if(i+3<s.length)o.push(n&255);}return o;}
function utf8dec(arr){var s="";for(var i=0;i<arr.length;i++)s+=String.fromCharCode(arr[i]);return decodeURIComponent(escape(s));}

function main(){
  var url=($request&&$request.url)||"";
  if(url.indexOf("uamonekeylogin/autoLogin")===-1 && url.indexOf("/biz-orange/LN/")===-1){$done({});return;}
  var h=($request&&$request.headers)||{};
  var qen=hget(h,"x-qen");
  var pair=KEYS[qen];
  if(!pair){$done({});return;}
  var body=bodyStr(($request&&$request.body)||"");
  if(!body){$done({});return;}
  // AES-128-CBC 解密（Loon 自带，Build988+）
  var plain="";
  try{
    var data=new Uint8Array(atobBytes(body));
    var key=new Uint8Array(pair[0].split("").map(function(c){return c.charCodeAt(0);}));
    var iv=new Uint8Array(pair[1].split("").map(function(c){return c.charCodeAt(0);}));
    var dec=$crypto.aes.decrypt(data,{mode:"cbc",key:key,iv:iv,padding:"pkcs7"});
    plain=utf8dec(Array.prototype.slice.call(dec));
  }catch(e){log("AES 解密失败（需 Loon Build 988+）: "+e);$done({});return;}
  try{
    var j=JSON.parse(plain);
    if(!j.xk||!j.tel){log("参数缺 xk/tel，跳过");$done({});return;}
    if(j.reqBody&&j.reqBody.devToken&&j.reqBody.riskToken){log("风险用户(devToken+riskToken)，跳过");$done({});return;}
    var old=read(KEY_PARAMS);
    if(old!==plain){
      write(KEY_PARAMS,plain);write(KEY_URL,url.split("?")[0]);write(KEY_QEN,qen);write(String(Date.now()),KEY_TIME);
      log("登录参数已捕获：xqen="+qen+" tel="+j.tel+" xk="+j.xk.slice(0,8)+"…");
      $notification.post("中国移动","登录参数已捕获 ✓","之后定时自动换票，免开 APP");
    }else log("参数无变化");
  }catch(e){log("解析失败: "+e);}
  $done({});
}
try{main();}catch(e){log("异常: "+e);$done({});}
