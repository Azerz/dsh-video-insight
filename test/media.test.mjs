/**
 * YouTube Cookie 转换的单元测试：把浏览器复制的 Cookie 头转成 yt-dlp 的 Netscape 格式。
 * 运行：node test/media.test.mjs
 */
import { classifyYtdlpError, cookieHeaderFromNetscape, netscapeCookies } from '../lib/media.js';

let pass = 0;
let fail = 0;
function check(name, ok) {
  if (ok) { pass += 1; console.log(`  ✓ ${name}`); } else { fail += 1; console.log(`  ✗ ${name}`); }
}

const text = netscapeCookies('SID=abc; HSID=def=ghi; ;  VISITOR_INFO1_LIVE=xyz');
const lines = text.trim().split('\n');
const rows = lines.filter((line) => line && !line.startsWith('#'));

check('生成 Netscape 头注释', lines[0].startsWith('# Netscape HTTP Cookie File'));
check('每个 Cookie 一行', rows.length === 3);
check('域名是 .youtube.com 且安全标记为 TRUE', rows.every((row) => row.startsWith('.youtube.com\tTRUE\t/\tTRUE\t')));
check('保留 Cookie 值里的等号', rows.some((row) => row.endsWith('\tHSID\tdef=ghi')));
check('忽略空项', !rows.some((row) => row.includes('\t\t')));
check('空输入只返回注释', netscapeCookies('').trim().split('\n').length === 2);

const ns = [
  '# Netscape HTTP Cookie File',
  '.youtube.com\tTRUE\t/\tTRUE\t4102444800\tSID\tabc',
  '.youtube.com\tTRUE\t/\tFALSE\t4102444800\tPREF\tf4=4000000&tz=Asia.Shanghai',
  '.google.com\tTRUE\t/\tFALSE\t4102444800\tNID\tnid-value',
  '.example.com\tTRUE\t/\tFALSE\t4102444800\tOTHER\tskip-me',
  '.youtube.com\tTRUE\t/\tFALSE\t1000\tEXPIRED\told',
  '# a comment line',
].join('\n');
const header = cookieHeaderFromNetscape(ns);
check('Netscape 转 Cookie 头：只取 youtube/google 域', header.includes('SID=abc') && header.includes('NID=nid-value') && !header.includes('OTHER'));
check('Netscape 转 Cookie 头：保留 = 号与斜杠', header.includes('PREF=f4=4000000&tz=Asia.Shanghai'));
check('Netscape 转 Cookie 头：过滤过期行', !header.includes('EXPIRED'));
check('Netscape 转 Cookie 头：用分号分隔', header.split('; ').length === 3);
check('Netscape 转 Cookie 头：空输入返回空串', cookieHeaderFromNetscape('') === '');

const bot = classifyYtdlpError('ERROR: [youtube] x: Sign in to confirm you\u2019re not a bot');
check('反机器人报错归类为 needs-cookies', bot && bot.code === 'needs-cookies');
const fmt = classifyYtdlpError('ERROR: [youtube] r5_LSmAmoh0: Requested format is not available');
check('只有 storyboard 时归类为 youtube-no-formats', fmt && fmt.code === 'youtube-no-formats');
check('格式不可用提示里带手动导入建议', Boolean(fmt && /手动粘贴字幕稿/.test(fmt.message)));
const gone = classifyYtdlpError('ERROR: [youtube] x: This video is unavailable');
check('不可用视频归类为 video-unavailable', gone && gone.code === 'video-unavailable');
check('其它报错不误判', classifyYtdlpError('ERROR: unable to download webpage') === null);

console.log(`\nmedia.test.mjs: pass ${pass}/${pass + fail}`);
if (fail > 0) process.exit(1);
