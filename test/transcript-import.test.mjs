/**
 * 手动导入字幕稿的解析测试。
 * 运行：node test/transcript-import.test.mjs
 */
import { clockToSeconds, parseTranscriptText } from '../lib/transcript-import.js';

let pass = 0;
let fail = 0;
function check(name, ok) {
  if (ok) { pass += 1; console.log(`  ✓ ${name}`); } else { fail += 1; console.log(`  ✗ ${name}`); }
}

check('mm:ss 解析', clockToSeconds('12:34') === 754);
check('h:mm:ss 解析', clockToSeconds('1:02:03') === 3723);
check('带方括号解析', clockToSeconds('[00:07]') === 7);
check('带毫秒解析', Math.abs(clockToSeconds('00:12.500') - 12.5) < 1e-6);
check('非法时间返回 null', clockToSeconds('abc') === null);

// YouTube「显示转录稿」复制出来的形态：时间戳独占一行
const yt = `0:05
Hi everyone, welcome back.
0:12
Today we talk about boot brands.
0:31
First, the leather.`;
const parsedYt = parseTranscriptText(yt);
check('时间戳独占一行：段数', parsedYt.segments.length === 3);
check('时间戳独占一行：首段起点', parsedYt.segments[0].start === 5);
check('时间戳独占一行：文本正确', parsedYt.segments[1].text.includes('boot brands'));
check('时间戳独占一行：end 不小于下一段 start', parsedYt.segments[0].end <= parsedYt.segments[1].start + 0.001);
check('时间戳独占一行：字数统计', parsedYt.chars > 60);

// 时间戳和文本同行
const inline = `[00:01] 开场白\n[00:09] 第一个品牌\n[00:20] 第二个品牌`;
const parsedInline = parseTranscriptText(inline);
check('同行时间戳：段数', parsedInline.segments.length === 3);
check('同行时间戳：起点', parsedInline.segments[2].start === 20);

// 纯文本
const plain = '第一段内容。\n第二段内容。\n第三段内容。';
const parsedPlain = parseTranscriptText(plain);
check('纯文本：按 5 秒均分', parsedPlain.segments.length === 3 && parsedPlain.segments[1].start === 5);

// 空输入
check('空输入返回空', parseTranscriptText('   ').segments.length === 0);

console.log(`\ntranscript-import.test.mjs: pass ${pass}/${pass + fail}`);
if (fail > 0) process.exit(1);
