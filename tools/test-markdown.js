#!/usr/bin/env node
/**
 * conversation.js md(raw) 单元测试：
 * 覆盖 GFM 表格、引用块、任务列表与嵌套列表、代码块与行内样式、安全转义、性能与流式未完成内容。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.resolve(process.env.WEB_ASSETS || path.join(__dirname, '..', 'src', 'www'), 'conversation.js');
const sandbox = { console, String, Number, Array, Object, Set, Map, RegExp, Math, JSON, Error };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(SRC, 'utf8'), sandbox, { filename: 'conversation.js' });
const md = vm.runInContext('md', sandbox);

let fail = 0;
let total = 0;
function check(name, cond, extra = '') {
  total++;
  console.log((cond ? 'PASS  ' : 'FAIL  ') + name + (extra ? '   ' + extra : ''));
  if (!cond) fail++;
}

const streamMarkdown = vm.runInContext('streamMarkdown', sandbox);
for (const sample of [
  '前言\r\n\r\n### 标题\n\n第一行\n列一 | 列二\n---|---\nA|B\n\n结尾',
  '开头\n\n1. 项目\n    - 子项\n2. 第二项\n\n> 引用\n> ~~~js\n> let n = 0;\n> ~~~\n\n完成',
  '甲\n\n乙\n\n丙\n\n```js\nconst x = "<tag>";\n```\n\n[链接](https://example.com)',
  '开头\n\n短句\n\n列一|列二\n-----|----\n1|2\n\n- [ ] 待办\n- [x] 已做',
]) {
  let prev, mismatch = -1;
  for (let i=0;i<=sample.length;i++) {
    const prefix = sample.slice(0,i);
    prev = streamMarkdown(prefix,prev);
    if (prev.blocks.join('') !== md(prefix)) { mismatch = i; break; }
  }
  const reset = streamMarkdown('改写回复',prev);
  check('逐字流式解析与整段结果一致，改写后重置 '+sample.slice(0,2),mismatch < 0 &&
    reset.keep === 0 && reset.blocks.join('') === md('改写回复'),mismatch < 0 ? '' : 'at '+mismatch);
}

console.log('=== 1. GFM 表格 ===');
{
  const out = md('|列|值|\n|---|---|\n|项目|42|');
  check('标准表格输出 table-scroll 与纯净 th/td',
    out === '<div class="table-scroll"><table><thead><tr><th>列</th><th>值</th></tr></thead><tbody><tr><td>项目</td><td>42</td></tr></tbody></table></div>',
    out);

  const noOuter = md('A | B\n--- | ---\n1 | 2');
  check('无外框竖线表格',
    noOuter.includes('<th>A</th><th>B</th>') && noOuter.includes('<td>1</td><td>2</td>'),
    noOuter);

  const single = md('|单列|\n|---|\n|内容|');
  check('单列表格',
    single === '<div class="table-scroll"><table><thead><tr><th>单列</th></tr></thead><tbody><tr><td>内容</td></tr></tbody></table></div>',
    single);

  const align = md('|默认|左|中|右|短中|\n|---|:---|:---:|---:|:-:|\n|0|1|2|3|4|');
  check('表格对齐属性（默认无 style，左/中/右/单短横）',
    align.includes('<th>默认</th>') &&
    align.includes('<th style="text-align:left">左</th>') &&
    align.includes('<th style="text-align:center">中</th>') &&
    align.includes('<th style="text-align:right">右</th>') &&
    align.includes('<th style="text-align:center">短中</th>') &&
    align.includes('<td>0</td>') &&
    align.includes('<td style="text-align:left">1</td>') &&
    align.includes('<td style="text-align:center">2</td>') &&
    align.includes('<td style="text-align:right">3</td>') &&
    align.includes('<td style="text-align:center">4</td>'),
    align);

  const codePipe = md('|表达式|多反引号|\n|---|---|\n|`a | b`|``x | ` y``|');
  check('单元格内单/多反引号含竖线不拆列',
    codePipe.includes('<td><code>a | b</code></td>') &&
    codePipe.includes('<td><code>x | ` y</code></td>'),
    codePipe);

  const escPipe = md('|转义|代码内转义|尾端|\n|---|---|---|\n|a\\|b|`c \\| d`|end\\|');
  check('单元格内外转义竖线与尾端转义竖线不拆列',
    escPipe.includes('<td>a|b</td>') &&
    escPipe.includes('<td><code>c | d</code></td>') &&
    escPipe.includes('<td>end|</td>'),
    escPipe);

  const bsPipe = md('|A|B|\n|---|---|\n|x\\\\|y|');
  check('双反斜杠后竖线仍拆列',
    bsPipe.includes('<td>x\\</td><td>y</td>'),
    bsPipe);

  const normalize = md('|A|B|C|\n|---|---|\n|1|\n|1|2|3|4|');
  const normalize3 = md('|A|B|C|\n|---|---|---|\n|1|\n|1|2|3|4|');
  check('表头与分隔行列数一致时才识别，且缺列补齐、多列截断',
    !normalize.includes('<table') &&
    normalize3.includes('<tr><td>1</td><td></td><td></td></tr>') &&
    normalize3.includes('<tr><td>1</td><td>2</td><td>3</td></tr>') &&
    !normalize3.includes('<td>4</td>'),
    normalize3);

  const inlineCell = md('|样式|危险|\n|---|---|\n|**粗体** `code` [站](https://example.org)|<img src=x onerror=alert(1)>|');
  check('表内行内样式与 HTML 转义',
    inlineCell.includes('<strong>粗体</strong>') &&
    inlineCell.includes('<code>code</code>') &&
    inlineCell.includes('<a rel="noreferrer noopener" href="https://example.org">站</a>') &&
    inlineCell.includes('&lt;img src=x onerror=alert(1)&gt;') &&
    !inlineCell.includes('<img'),
    inlineCell);

  const notTable = md('a \\| b\n---\n普通文本\n\n`a | b`\n---\n普通文本');
  check('转义竖线和行内代码竖线不误判为表格',
    !notTable.includes('<table'),
    notTable);

  const noPipeSingle = md('Header\n---');
  check('无竖线的两行不误判为单列表格',
    !noPipeSingle.includes('<table') && noPipeSingle.includes('<hr>'),
    noPipeSingle);

  const followed = md('|A|B|\n|---|---|\n|1|2|\n### 紧贴标题');
  check('表格紧贴后续块正确断行',
    followed.includes('</tbody></table></div><h4>紧贴标题</h4>'),
    followed);
}

console.log('\n=== 2. 引用块 ===');
{
  const single = md('> 第一行\n> 第二行');
  check('单引用多行软换行', single === '<blockquote><p>第一行<br>第二行</p></blockquote>', single);

  const multiPara = md('> 第一段\n>\n> 第二段');
  check('引用空行分段', multiPara === '<blockquote><p>第一段</p><p>第二段</p></blockquote>', multiPara);

  const nested = md('> 外层\n> > 内层\n> > > 第三层');
  check('嵌套引用',
    nested.includes('<blockquote><p>外层</p><blockquote><p>内层</p><blockquote><p>第三层</p></blockquote></blockquote></blockquote>'),
    nested);

  const rich = md('> ## 引用标题\n>\n> - [x] 已做\n> - [ ] 待做\n>\n> ```js\n> const a = 1;\n> ```\n>\n> |K|V|\n> |---|---|\n> |x|y|');
  check('引用内含标题、任务列表、代码块与表格',
    rich.startsWith('<blockquote>') && rich.endsWith('</blockquote>') &&
    rich.includes('<h3>引用标题</h3>') &&
    rich.includes('<ul class="task-list">') &&
    rich.includes('<div class="code">') &&
    rich.includes('<div class="table-scroll"><table>'),
    rich);

  const deep = md('> '.repeat(20) + '深层文本');
  check('超深嵌套引用安全不崩溃且保留文本',
    deep.includes('<blockquote>') && deep.includes('深层文本'),
    deep.slice(0, 120));
}

console.log('\n=== 3. 任务列表与普通列表 ===');
{
  const tasks = md('- [ ] 待办\n- [x] 完成\n- [X] 大写完成');
  check('无序任务列表类名与 disabled checkbox',
    tasks.includes('<ul class="task-list">') &&
    tasks.includes('<li class="task-item"><input class="task-box" type="checkbox" disabled aria-label="未完成"><span class="task-text">待办</span></li>') &&
    tasks.includes('<li class="task-item done"><input class="task-box" type="checkbox" checked disabled aria-label="已完成"><span class="task-text">完成</span></li>') &&
    tasks.includes('<li class="task-item done"><input class="task-box" type="checkbox" checked disabled aria-label="已完成"><span class="task-text">大写完成</span></li>'),
    tasks);

  const ordTasks = md('1. [ ] 第一\n2. [x] 第二');
  check('有序任务列表输出 ol.task-list',
    ordTasks.startsWith('<ol class="task-list">') && ordTasks.endsWith('</ol>'),
    ordTasks);

  const mixed = md('- 普通\n- [ ] 任务\n- [x] 已完成\n- 普通2');
  check('混合普通项与任务项拆分为独立容器',
    mixed === '<ul><li>普通</li></ul><ul class="task-list"><li class="task-item"><input class="task-box" type="checkbox" disabled aria-label="未完成"><span class="task-text">任务</span></li><li class="task-item done"><input class="task-box" type="checkbox" checked disabled aria-label="已完成"><span class="task-text">已完成</span></li></ul><ul><li>普通2</li></ul>',
    mixed);

  const nested = md('- [ ] 父任务\n  - 子普通1\n  - 子普通2\n- [x] 另一任务\n  - [ ] 子任务');
  check('缩进嵌套子列表与嵌套任务列表',
    nested.includes('<ul><li>子普通1</li><li>子普通2</li></ul></li>') &&
    nested.includes('<ul class="task-list"><li class="task-item"><input class="task-box" type="checkbox" disabled aria-label="未完成"><span class="task-text">子任务</span></li></ul></li>'),
    nested);

  const linkItems = md('- [link](https://example.org)\n- [x](https://example.org/x)');
  check('列表内链接不被误判为任务项',
    !linkItems.includes('task-list') &&
    !linkItems.includes('task-item') &&
    linkItems.includes('<li><a rel="noreferrer noopener" href="https://example.org">link</a></li>') &&
    linkItems.includes('<li><a rel="noreferrer noopener" href="https://example.org/x">x</a></li>'),
    linkItems);
}

console.log('\n=== 4. 代码块、标题、分割线与行内样式 ===');
{
  const bt = md('```js\nconsole.log(1 < 2);\n```');
  check('反引号代码块保留 saveCode 和 code 按钮',
    bt.includes('<div class="code"><div class="bar"><span>js</span>') &&
    bt.includes('<button data-action="saveCode" aria-label="另存为项目文件">') &&
    bt.includes('<button data-action="code">') &&
    bt.includes('<pre><code>console.log(1 &lt; 2);</code></pre>'),
    bt);

  const tilde = md('~~~py\nprint("hi")\n~~~');
  check('波浪线代码块',
    tilde.includes('<span>py</span>') && tilde.includes('print(&quot;hi&quot;)'),
    tilde);

  const nestedFence = md('````md\n```js\nconst a = 1;\n```\n````');
  check('四反引号围栏包含三反引号',
    nestedFence.includes('<span>md</span>') && nestedFence.includes('```js\nconst a = 1;\n```'),
    nestedFence);

  const hrHead = md('# H1\n## H2\n### H3\n#### H4 ##\n---\n***\n___');
  check('标题层级与分割线',
    hrHead.includes('<h3>H1</h3><h3>H2</h3><h4>H3</h4><h4>H4</h4><hr><hr><hr>'),
    hrHead);

  const inline = md('**bold** *italic* ~~del~~ `code` ``a ` b`` **`c`** ***bi*** **b *i*** *i **b***');
  check('行内样式与多反引号代码及嵌套',
    inline.includes('<strong>bold</strong>') &&
    inline.includes('<em>italic</em>') &&
    inline.includes('<del>del</del>') &&
    inline.includes('<code>code</code>') &&
    inline.includes('<code>a ` b</code>') &&
    inline.includes('<strong><code>c</code></strong>') &&
    inline.includes('<strong><em>bi</em></strong>') &&
    inline.includes('<strong>b <em>i</em></strong>') &&
    inline.includes('<em>i <strong>b</strong></em>'),
    inline);

  const keep = md('foo_bar __init__ 2 * 3 * 4 C:\\Users\\test D:\\.git');
  check('不误伤下划线标识符、乘号与 Windows 路径',
    keep.includes('foo_bar __init__ 2 * 3 * 4 C:\\Users\\test D:\\.git') &&
    !keep.includes('<em>') && !keep.includes('<strong>'),
    keep);

  const urlParen = md('[Wiki](https://en.wikipedia.org/wiki/Foo_(bar)) [`arr[0]`](https://example.org/a)');
  check('链接支持单层括号与行内代码标签',
    urlParen.includes('<a rel="noreferrer noopener" href="https://en.wikipedia.org/wiki/Foo_(bar)">Wiki</a>') &&
    urlParen.includes('<a rel="noreferrer noopener" href="https://example.org/a"><code>arr[0]</code></a>'),
    urlParen);

  const escaped = md('\\*not italic\\* \\`not code\\` \\| pipe');
  check('反斜杠转义 Markdown 符号',
    escaped === '<p>*not italic* `not code` | pipe</p>',
    escaped);
}

console.log('\n=== 5. 安全转义与性能 ===');
{
  const xss = md([
    '# <script>alert(1)</script>',
    '<img src=x onerror=alert(2)> <svg onload=alert(3)>',
    '> <script>alert(4)</script>',
    '- [ ] <img src=x onerror=alert(5)>',
    '|<th>|<b>|',
    '|---|---|',
    '|<svg onload=alert(6)>|`<b>`|',
    '[js](javascript:alert(7)) [data](data:text/html,<script>x</script>) [file](file:///etc/passwd)',
    '[bad](https://example.com" onclick="alert(8))',
    '[ok](http://example.com/p)',
  ].join('\n'));
  check('所有位置 HTML 标签全量转义，无原生危险标签或注入属性',
    !/<(?:script|img|svg|b)\b/i.test(xss) &&
    !/<a\b[^>]*\bon\w+=/i.test(xss) &&
    xss.includes('&lt;script&gt;alert(1)&lt;/script&gt;') &&
    xss.includes('&lt;img src=x onerror=alert(2)&gt;') &&
    xss.includes('&lt;svg onload=alert(6)&gt;') &&
    xss.includes('<th>&lt;th&gt;</th>'),
    xss);
  check('非 http(s) 协议与含引号 URL 不生成 <a>',
    !xss.includes('href="javascript:') &&
    !xss.includes('href="data:') &&
    !xss.includes('href="file:') &&
    xss.includes('<a rel="noreferrer noopener" href="http://example.com/p">ok</a>'),
    xss);
  check('明确检查拒绝 javascript/data/file 链接',
    !md('[a](javascript:alert(1))').includes('<a ') &&
    !md('[a](data:text/html,hi)').includes('<a ') &&
    !md('[a](file:///tmp/x)').includes('<a ') &&
    !md('[a](https://x.com"onclick="y)').includes('<a '),
    '');

  const nasty = [
    '*'.repeat(4000),
    '**a '.repeat(1500),
    '~~b '.repeat(1500),
    '`c '.repeat(1500),
    '['.repeat(4000),
    '[['.repeat(2000) + '](' + 'a'.repeat(50),
  ].join('\n');
  const t0 = Date.now();
  const perfOut = md(nasty);
  const dt = Date.now() - t0;
  check('畸形未闭合符号渲染耗时 < 200ms', perfOut.length > 0 && dt < 200, dt + ' ms');
}

console.log('\n=== 6. 流式未完成内容 ===');
{
  check('空与 null/undefined 输入', md('') === '' && md(null) === '' && md(undefined) === '');
  check('未闭合代码块',
    md('```sh\necho ok').includes('<pre><code>echo ok</code></pre>'));
  check('未闭合行内标记平稳降级',
    md('**bold').includes('**bold') &&
    md('*italic').includes('*italic') &&
    md('`code').includes('`code') &&
    md('~~del').includes('~~del') &&
    md('[a](https://example.org/part').includes('[a](https://example.org/part'));
  check('表格仅表头', md('|A|B|') === '<p>|A|B|</p>');
  check('表格半截分隔行', !md('|A|B|\n|---').includes('<table'));
  check('表格 0 行表体',
    md('|A|B|\n|---|---|') === '<div class="table-scroll"><table><thead><tr><th>A</th><th>B</th></tr></thead><tbody></tbody></table></div>');
  check('表格单元格内未闭合反引号',
    md('|A|B|\n|---|---|\n|`open|cell|').includes('<td>`open</td><td>cell</td>'));
  check('空引用', md('>') === '<blockquote></blockquote>');
  check('半截任务项',
    md('- [').includes('<li>[</li>') &&
    md('- [ ]').includes('<li class="task-item"><input class="task-box" type="checkbox" disabled aria-label="未完成"><span class="task-text"></span></li>'));
  check('单行三反引号不当作代码围栏',
    md('```inline```').includes('<code>inline</code>'));
}

console.log('\n' + (fail === 0 ? `ALL PASS (${total} checks)` : `${fail} / ${total} FAILED`));
process.exitCode = fail === 0 ? 0 : 1;
