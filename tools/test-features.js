#!/usr/bin/env node
// No Android, home directory listing, or network. All workspace operations use a disposable fixture.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const scope = vm.createContext({ require, TextEncoder, b64utf8:s=>Buffer.from(s).toString('base64') });
const assets = process.env.WEB_ASSETS || path.join(__dirname,'../src/www');
for (const f of ['conversation.js','workspace.js','project.js','workbench.js','library.js']) {
  const source = fs.readFileSync(path.resolve(assets,f),'utf8');
  vm.runInContext(source,scope,{filename:f});
}
const { Conversations, md, workspaceCommand,projectCommand,projectLocations,Transcript,formatPrompt,promptParts } =
  vm.runInContext('({ Conversations, md, workspaceCommand,projectCommand,projectLocations,Transcript,formatPrompt,promptParts })',scope);
let count = 0;
function check(value, title) { assert.ok(value,title); console.log('PASS ',title); count++; }
const storage = new Map();
const storageProvider = {getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
const open = ()=>Conversations.open(storageProvider,[{id:1,title:'上一版标题'}],s=>assert.fail(s));
const chats = open();
check(chats.items[0].legacy && !chats.read(chats.items[0].id),'保留旧版标题，不伪造正文');
const chat = { id:'local', sid:'remote', cwd:'/root/项目 A', ref:'/root/示例', draft:'下一个问题', messages:[
  {role:'user',text:'检查代码'}, {role:'assistant',tool:{name:'do-not-store',cmd:'do-not-store',output:'do-not-store',status:'ok'}},
  {role:'assistant',text:'部分输出',streaming:true},
] };
chats.save(chat);
const loaded = open().read(chats.active);
check(loaded.draft===chat.draft && loaded.sid===chat.sid && loaded.ref===chat.ref,'草稿、路径和会话 ID 持久化');
check(loaded.cwd===chat.cwd && open().items[0].cwd===chat.cwd,'本地会话和搜索索引保留项目目录');
check(!JSON.stringify(loaded).includes('do-not-store') && loaded.messages[1].tool.archived,'不持久化工具命令与输出');
check(loaded.messages[2].interrupted && !loaded.messages[2].streaming,'加载未完成的回复时清理等待态');
chats.rename(chat.id,'新的标题');
check(open().read(chat.id).title==='新的标题','重启读取重命名后的记录');
check(chats.remove(chat.id) && !open().read(chat.id) && !storage.has('codex.chat.v2.local'),'删除后不留本地缓存');
{
  const key='codex.chat.v2.', cwd='/root/原项目';
  const old={id:'old',title:'旧对话',cwd,channel:'server',restricted:true};
  const disk=new Map([[key+'index',JSON.stringify({...old,active:old.id,items:[old]})],
    [key+old.id,JSON.stringify({...old,sid:'remote',messages:[{role:'assistant',text:'旧回复'}]})]]);
  const backing={getItem:k=>disk.get(k),setItem:(k,v)=>disk.set(k,v),removeItem:k=>disk.delete(k)};
  const reopen=()=>Conversations.open(backing,[],s=>assert.fail(s));
  const store=reopen();
  check(store.engine==='codex' && store.items[0].engine==='codex' && store.read(old.id).engine==='codex' &&
    store.restricted && store.channel===old.channel,'旧索引和正文缺少引擎时采用 Codex，保留渠道和权限');
  const engine='antigravity', id='agy', data={id,engine,cwd:'/root/另一个项目',sid:'same',draft:'新草稿',
    messages:[{role:'assistant',text:'新回复',engine:'codex'}],queue:[{text:'稍后追问'}]};
  check(store.activate('',data.cwd,'',false,engine) && store.activate('') && reopen().engine===engine &&
    !reopen().channel && !reopen().restricted,'空白反重力会话重启后保留引擎，不携带上一个渠道或权限');
  check(store.save(data) && store.activate(old.id) && reopen().engine==='codex' && reopen().channel===old.channel &&
    reopen().restricted && reopen().cwd===cwd && store.read(id).engine===engine && store.read(id).messages[0].engine===engine,
    '恢复旧会话同步切换引擎、目录及权限，另一条会话的作者由所属引擎决定');
  check(store.activate(id) && store.rename(id,'反重力记录') && store.folder('','项目') && store.move([id],'项目') &&
    reopen().engine===engine && reopen().search('反重力记录')[0].engine===engine && reopen().read(id).sid===data.sid &&
    reopen().read(id).draft===data.draft && reopen().read(id).queue[0].text==='稍后追问','重命名、分类、搜索与重新打开保留反重力会话、草稿和未发队列');
  const intact=JSON.stringify([...disk]);
  check(!store.activate('',cwd,'server',false,engine) && !store.activate('',cwd,'',true,engine) &&
    !store.activate(id,cwd,'',false,'codex') && !store.activate('',cwd,'',false,'unknown') &&
    !store.save({...data,channel:'server'}) && !store.save({...data,restricted:true}) && !store.save({...data,engine:'codex'}) &&
    !store.save({...data,id:'bad',engine:'unknown'}) && JSON.stringify([...disk])===intact && store.engine===engine,
    '禁止反重力绑定 Codex 渠道或只读权限，禁止给已有会话换引擎，失败不改记录');
  const raw=disk.get(key+id);
  const warnings=[];
  const blocked=Conversations.open({...backing,setItem(k,v){
    if(k===key+'index')throw Error('full');
    backing.setItem(k,v);
  }},[],s=>warnings.push(s));
  check(!blocked.activate(old.id) && !blocked.save({...data,id:'new',engine:'codex'}) && warnings.length===1 &&
    blocked.engine===engine && blocked.active===id && reopen().engine===engine && JSON.stringify([...disk])===intact,
    '切换引擎时索引写入失败，保留活动引擎并回滚新记录');
  check([{engine:'codex'},{channel:'server'},{restricted:true},{engine:'other'}].every(changes=>{
    disk.set(key+id,JSON.stringify({...JSON.parse(raw),...changes}));return !reopen().read(id);
  }),'索引和正文引擎不一致或配置不兼容时，禁止带着原会话编号连接其他引擎');
  disk.set(key+id,raw);
  const exported=Transcript.render(reopen().read(id).messages,'json');
  check(!exported.includes('engine') && !exported.includes(engine) && JSON.stringify(Transcript.parseReplay(exported))===
    '[{"role":"assistant","text":"新回复"}]','回放文件仅导出正文和角色，不携带本地引擎身份');
  const pages=vm.runInContext('ChatCard',scope).paginate({measureText:()=>({width:1})},[
    {role:'assistant',engine,text:'一行\n'.repeat(110)}]);
  check(pages.length>1 && pages.every(p=>p.blocks.every(b=>b.author==='Antigravity')) &&
    Transcript.render(reopen().read(id).messages,'md').includes('## Antigravity') &&
    Transcript.render(reopen().read(old.id).messages,'txt').startsWith('Codex') &&
    Transcript.author(Transcript.parseReplay(exported)[0])==='助手',
    '跨页长图和文本使用被选回复的作者，外来回放不冒充特定引擎');
}
for (let i=0;i<42;i++) chats.save({...chat,id:'n'+i});
check(chats.items.length===40 && !storage.has('codex.chat.v2.n0') && chats.read('n41'),'记录数量限制与旧正文清理');
chats.save({id:'long',messages:[{role:'assistant',text:'长'.repeat(160000)+'结尾'}]});
check(chats.read('long').clipped && chats.read('long').messages[0].text.endsWith('结尾'),'长对话仅缓存最近部分且明确标注');
const errors=[];
const full = Conversations.open({getItem:()=>null,setItem:()=>{throw Error('full');}},[],x=>errors.push(x));
check(!full.save(chat) && errors.length===1,'存储失败有提示');
const markdown = md('# 一级\n<em>普通文本</em>\n\n- **重点**\n- `a > b`\n\n```js\nif (a < b) {}\n```');
check(markdown.includes('&lt;em&gt;') && markdown.includes('<h3>') && markdown.includes('<strong>') && markdown.includes('<li>'),'支持标题、列表和代码，HTML 当作文字显示');
check(md('|列|值|\n|---|---|\n|项目|42|').includes('<td>42</td>'),'Markdown 表格');
check(md('```sh\necho ok').includes('<code>echo ok</code>'),'流式代码块尚未闭合时仍可阅读');
check(!md('[本地](file:///example)').includes('<a ') && md('[文档](https://example.org/)').includes('<a '),'只把 HTTP 与 HTTPS 链接渲染为外链');
const multi={text:'路径测试',refs:['/root/sample.png','/root/readme.txt','/root/readme.txt'],images:['/root/sample.png'],goal:'交付新版',plan:true};
check(promptParts(multi).refs.length===2 && formatPrompt(multi).includes('交付新版') && formatPrompt(multi).includes('只读分析') &&
      formatPrompt(multi).includes('readme.txt') && !formatPrompt(multi).includes('sample.png'),'路径去重、目标与计划提示拼装，图片路径不混入问题正文');
check(promptParts({refs:Array.from({length:15},(_,i)=>'/root/'+i)}).refs.length===9,'最多选择九个路径');
const chat2={id:'more',sid:'keep',cwd:'/root/project',title:'编辑器',queue:[multi],...multi,
  messages:[{role:'user',...multi},{role:'assistant',text:'正文中的 ONLYHIT 词语',starred:true}]};
chats.save(chat2);chats.flag('more','pinned',true);chats.save(chat2);
let again=open();
check(again.search('onlyhit')[0].at===1 && again.search('onlyhit')[0].excerpt.includes('ONLYHIT'),'正文检索返回命中摘要和消息位置');
check(again.search('','stars')[0].pinned && again.read('more').messages[1].starred,'消息收藏和会话置顶跨保存、重载保留');
const staged=again.read('more');
check(staged.queue[0].images[0]==='/root/sample.png' && staged.queue[0].plan && staged.goal===multi.goal && !staged.queueRun,'队列持久化不携带自动发送状态');
again.flag('more','archived',true);
check(!open().search('onlyhit').length && open().search('onlyhit','archive').length===1,'归档不删除正文，可在归档中搜索');
const before=storage.get('codex.chat.v2.more');
check(again.folder('','功能测试') && !again.folder('','功能测试') && !again.folder('','\u202e') && again.move(['more','n41'],'功能测试'),
      '对话文件夹支持批量分类，避免重名和方向控制符');
check(open().search('','archive','功能测试').length===1 && open().search('功能测试')[0].id==='n41' &&
      open().read('more').cwd===chat2.cwd && storage.get('codex.chat.v2.more')===before,'分类与归档组合筛选，目录、会话及正文不变');
check(again.folder('功能测试','移动端开发') && open().read('more').folder==='移动端开发' && !again.move(['n41','missing'],'') &&
      open().read('n41').folder==='移动端开发','重命名同步分类，批量操作遇到失效对话整体放弃');
check(again.folder('移动端开发','') && !open().folders.length && open().read('more').folder==='' && open().read('more').sid==='keep','移除分类保留会话，恢复未分类状态');
const projectRows=[
  {cwd:'/root/示例 A',updated:1,folder:'/root/对话分类'}, {cwd:'/root/示例 A',updated:3,draft:true,archived:true},
  {cwd:'/root/示例 B',updated:7}, {cwd:'/root/示例 B/子项目',updated:4}, {cwd:'/root/新项目',legacy:true},
  {cwd:'/root/../other'}, {cwd:'/root/.hidden'}, {cwd:'/root/credentials.json'}, {cwd:'/rooted/other'}, {cwd:'/root/'},
];
const projects=()=>projectLocations(storageProvider,'/root');
const byHistory=projects().list(projectRows,'/root/当前');
check(byHistory.map(p=>p.cwd).join(',')==='/root/当前,/root/示例 B,/root/示例 B/子项目,/root/示例 A,/root' &&
  byHistory[0].current && byHistory[3].count===2,'项目按当前和最近使用排序，按路径去重，含归档草稿，不将对话分类作为路径');
check(projects().list(projectRows,'/root/当前','示例 b').length===2 && !projects().list(projectRows,'/root','对话分类').length,
  '项目筛选只匹配完整路径中的文字，忽略大小写');
const chatIndex=storage.get('codex.chat.v2.index');
check(!projects().toggle('/root/示例 A') && projects().list(projectRows,'/root')[1].favorite &&
  projects().list([],'/root')[1].cwd==='/root/示例 A' && projects().list([],'/root')[1].count===0 &&
  !projects().toggle('/root/示例 A') && projects().list([],'/root').length===1 && chatIndex===storage.get('codex.chat.v2.index'),
  '收藏项目跨会话保留，取消收藏不触碰会话索引');
const broken=projectLocations({getItem:()=>'{',setItem:()=>{throw Error('full');}},'/root');
check(broken.toggle('/root/示例 A') && broken.list([],'/root').length===1 && projects().toggle('/root/../no') && projects().toggle('/root/.hidden'),
  '收藏拒绝越界和隐藏路径，写入失败不误报成功');

// Exercise the actual browser handlers with a tiny in-memory listing and independent job IDs.
{
  const nodes=new Map(),cancelled=[];
  const element=sel=>{
    if (!nodes.has(sel)) nodes.set(sel,{value:'',classList:{remove(){},toggle(){}},addEventListener(){},
      setAttribute(key,value){this[key]=value;},insertAdjacentHTML(){}});
    return nodes.get(sel);
  };
  let job=0,returns=0;
  const browser=vm.runInNewContext('('+scope.createBrowser.toString()+')()',{
    $:element,appInfo:{root:'/root'},state:{cwd:'/root'},hasBridge:true,showPanel(){},closePanel(){},
    clearTimeout(){},setTimeout(){},workspaceCommand:p=>p,icon:()=>'',esc:String,Transfers:{can:()=>false},
    Codex:{exec:()=>++job,kill:id=>cancelled.push(id)}
  });
  const enter=(name,dir=true)=>{
    browser.accept(job,'out',JSON.stringify({entries:[{name,dir}],total:1}));browser.accept(job,'exit','0');
    element('#fileList').onclick({target:{closest:()=>({dataset:{index:'0'},hasAttribute:()=>false})}});
  };
  const up=element('#fileUp'),location=()=>element('#filePath').textContent;
  const previous=()=>{returns++;browser.close();};
  browser.view('/root/项目',true,0,previous);enter('源码');enter('组件');enter('页面.js',false);
  const pending=job;
  up.onclick();
  check(location()==='/root/项目/源码/组件' && !returns && cancelled.includes(pending) && !browser.accept(pending,'exit','0'),
    '浏览项目内文件返回到父目录，撤销读取，忽略迟到的旧结果');
  check(browser.back() && location()==='/root/项目/源码' && browser.back() && location()==='/root/项目' && !returns &&
    !up.hidden && !up.disabled && up.onclick() && returns===1,'浏览子目录时逐层返回，抵达项目起点后再回到项目列表');
  browser.view('/root',true,0,previous);enter('子项目');
  check(browser.back() && location()==='/root' && !up.hidden && !up.disabled && browser.back() && returns===2 && !browser.back(),
    '从项目列表浏览根目录也能用系统返回键回到来源，回调只触发一次');
  browser.view('/root/项目/命中.txt',false,0,previous);
  check(browser.back() && returns===3,'从搜索或改动列表直接预览文件后返回原列表');
  browser.view('/root/项目',true,0,previous);browser.close();browser.view('/root/项目/新文件.txt');
  check(browser.back() && location()==='/root/项目' && browser.back() && location()==='/root' && up.hidden && up.disabled &&
    !browser.back() && returns===3,'保存后独立预览文件按路径返回，不沿用旧项目回调');
  browser.open();check(!browser.back() && up.hidden && up.disabled,'普通浏览从根目录打开时由面板处理返回');browser.close();
}
const exportData=[{role:'user',text:'token=example123 https://u:secret123@example.test/ <script>alert(1)</script>',refs:['/root/private']},
  {role:'assistant',tool:{name:'dont-export-tool',output:'secret command'}},
  {role:'assistant',text:'正在写',streaming:true},{role:'assistant',text:'正文与 **Markdown**'}];
const html=Transcript.render(exportData,'html');
check(!['example123','secret123','dont-export-tool','secret command','/root/private','正在写','<script>'].some(s=>html.includes(s)) &&
      html.includes('&lt;script&gt;') && html.includes("default-src 'none'"),'离线网页导出隐藏常见密钥，排除工具与未完成回复，所有用户内容转义');
check(Transcript.render(exportData,'txt',false).includes('example123') && Transcript.render(exportData,'md').includes('**Markdown**'),'主动关闭遮盖后可导出正文，Markdown 保留基本格式');
check(!Transcript.mask('Authorization: Bearer local-demo-12345\napi_key="test input 123"').includes('123'),'多种常见敏感字段默认遮盖');
const replayJSON=Transcript.render(exportData,'json');
check(Transcript.parseReplay(replayJSON).length===2 && !replayJSON.includes('example123') && !replayJSON.includes('dont-export-tool'),'回放文件只带已选正文，并沿用遮盖策略');
const withMetadata=JSON.stringify({format:'codex-mobile-chat-v1',sid:'remote',cwd:'/tmp',engine:'antigravity',channel:'foreign',
  messages:[{role:'user',text:'A',engine:'antigravity',ref:'/root',tool:{name:'test'}}]});
check(JSON.stringify(Transcript.parseReplay(withMetadata))==='[{"role":"user","text":"A"}]','导入的回放不会恢复会话、目录、引擎、渠道或工具信息');
check(['{}','',JSON.stringify({format:'codex-mobile-chat-v1',messages:[{role:'system',text:'hi'}]})].every(raw=>{
  try { Transcript.parseReplay(raw);return false; } catch (_) {return true;}
}),'拒绝格式错误、未知格式与非对话角色');
const work = fs.mkdtempSync(path.join(os.tmpdir(),'codex-file-test-'));
try {
  const run = (rel='',offset=0,filter='') => {
    const cmd=workspaceCommand(rel,offset,filter).replace('exec /opt/node/bin/node','exec node');
    return JSON.parse(execFileSync('bash',['-c',cmd],{cwd:work,encoding:'utf8',env:{PATH:process.env.PATH,LANG:'C.UTF-8'}}));
  };
  const folder = path.join(work,'目录');fs.mkdirSync(folder);
  const file = "名称含 空格 ' $.js";
  fs.writeFileSync(path.join(folder,file),'示例内容');
  fs.writeFileSync(path.join(work,'.hidden'),'隐藏');
  fs.writeFileSync(path.join(work,'plain.txt'),'正文');
  fs.symlinkSync(folder,path.join(work,'link'));
  check(run().entries.map(i=>i.name).join(',')==='目录,plain.txt','目录优先且跳过隐藏文件和符号链接');
  check(run('目录/'+file).body==='示例内容','非 ASCII 路径、空格和引号可靠传递');
  check(run('link').error && run('.hidden').error && run('..').error,'目录范围校验');
  fs.writeFileSync(path.join(work,'archive.bin'),Buffer.from([1,0,2]));
  check(run('archive.bin').binary && !run('archive.bin').body,'不展示二进制文件内容');
  fs.writeFileSync(path.join(work,'big.txt'),'x'.repeat(70000));
  const big=run('big.txt');
  check(big.truncated && big.body.length===48*1024,'超长文件按字节限制预览');
  fs.writeFileSync(path.join(work,'unicode.txt'),'a'+'中'.repeat(20000));
  const unicode = run('unicode.txt');
  check(unicode.truncated && unicode.body.endsWith('中') && !unicode.body.includes('�'),'截断多字节字符时不产生乱码');
  for (let n=0;n<115;n++) fs.writeFileSync(path.join(folder,'file'+n+'.txt'),'');
  check(run('目录').entries.length===100 && run('目录',100).entries.length===16,'大目录分页');
  check(run('目录',0,'.JS').total===1 && run('目录',0,'.JS').entries[0].name===file,'筛选覆盖整个目录且忽略大小写');
  function project(req,cwd=work) {
    const cmd=projectCommand(req).replace('exec /opt/node/bin/node','exec node');
    return JSON.parse(execFileSync('bash',['-c',cmd],{cwd,encoding:'utf8',env:{PATH:process.env.PATH,LANG:'C.UTF-8'}}));
  }
  const checkDir=name=>project({op:'checkDir',name});
  check(checkDir('').directory && checkDir('目录').directory && checkDir('plain.txt').error && checkDir('link').error &&
    checkDir('目录/../目录').error && checkDir('/root').error && checkDir('.hidden').error,'切换前只读检查工作区根目录和子目录，拒绝普通文件、链接与无效路径');
  const tempDir=path.join(folder,'示例工程');
  fs.mkdirSync(tempDir);
  check(checkDir('目录/示例工程').directory && checkDir('link/示例工程').error,'验证时逐级检查，无法用链接父目录打开真实子项目');
  fs.chmodSync(tempDir,0o000);
  try { check(checkDir('目录/示例工程').error,'无访问权限的项目不能启动对话'); }
  finally { fs.chmodSync(tempDir,0o700); fs.rmdirSync(tempDir); }
  check(checkDir('目录/示例工程').error && !fs.existsSync(tempDir),'已删除的项目不会被自动重建');
  const protectedFiles=['credentials.json','local.properties','google-services.json','sample.pfx','id_ed25519.pub','key.properties'];
  const policyDir=path.join(work,'可见性测试'),publicFile='public.txt',marker='本地测试占位符';
  fs.mkdirSync(policyDir);
  for (const p of [...protectedFiles,publicFile]) fs.writeFileSync(path.join(policyDir,p),marker);
  const onlyPublic=rows=>rows.length===1 && rows[0].name===publicFile;
  check(onlyPublic(run('可见性测试').entries) && protectedFiles.every(p=>run('可见性测试/'+p).error),
    '目录浏览和直接预览均排除凭据、构建属性、服务配置、证书和公钥');
  check(onlyPublic(project({op:'search',q:'.',byName:true},policyDir).hits) && onlyPublic(project({op:'search',q:marker},policyDir).hits),
    '文件名和正文搜索采用与目录预览相同的敏感项过滤规则');
  for (const p of [...protectedFiles,publicFile]) fs.unlinkSync(path.join(policyDir,p));
  fs.rmdirSync(policyDir);
  check(project({op:'status'}).error,'普通文件夹显示仓库提示');
  check(project({op:'mkdir',name:'示例 项目'}).saved && project({op:'mkdir',name:'示例 项目'}).error,'新建目录拒绝覆盖同名目录');
  const repo=path.join(work,'示例 项目');
  const name="路径 ' \" $ 文档.md";
  const body='第一行\n第二行 示例\n第三行\n';
  const write=(content,revision='')=>project({op:'write',name,content,revision},repo);
  check(write(body).saved && run('示例 项目/'+name).body===body && write('覆盖').error,'正确创建包含空格、引号和多字节内容的文件，拒绝覆盖');
  const filePath=path.join(repo,name);
  const revision=run('示例 项目/'+name).revision;
  fs.writeFileSync(filePath,'别处修改');
  check(write('我的修改',revision).error && fs.readFileSync(filePath,'utf8')==='别处修改','保存冲突保留外部修改');
  fs.chmodSync(filePath,0o750);
  check(write(body,run('示例 项目/'+name).revision).saved && (fs.statSync(filePath).mode&0o777)===0o750 &&
    !fs.readdirSync(repo).some(p=>p.startsWith('.mobile-')),'原子保存保留执行位并清理临时文件');
  check(write('x'.repeat(49153),revision).error && write('a\0b',revision).error,'拒绝超出编辑上限和含 NUL 的正文');
  for(const invalid of ['.secret','../elsewhere','folder/name','secret.pem','\u202Efile']) {
    check(project({op:'write',name:invalid,content:'bad'},repo).error,'不能新建此路径 '+JSON.stringify(invalid));
  }
  fs.symlinkSync(filePath,path.join(repo,'alias'));
  check(project({op:'write',name:'alias',content:'blocked',revision},repo).error && fs.readFileSync(filePath,'utf8')===body,'链接不可用于覆盖源文件');
  fs.writeFileSync(path.join(repo,'.hidden'),'第二行 示例');
  fs.mkdirSync(path.join(repo,'node_modules'));fs.writeFileSync(path.join(repo,'node_modules','a'),'第二行 示例');
  const hits=project({op:'search',q:'第二行'},repo).hits;
  check(hits.length===1 && hits[0].line===2 && hits[0].name===name,'按内容搜索返回准确行号，跳过符号链接、隐藏项和依赖目录');
  check(project({op:'search',q:'文档.MD',byName:true},repo).hits[0].name===name,'按文件名搜索忽略大小写');
  const git=(...args)=>execFileSync('git',['-c','user.name=Local Fixture','-c','user.email=fixture@example.invalid','-c','commit.gpgSign=false','-c','core.hooksPath=/dev/null',...args],
    {cwd:repo,env:{PATH:process.env.PATH,LANG:'C.UTF-8',HOME:work,GIT_CONFIG_NOSYSTEM:'1'}});
  git('init','-q','-b','demo');
  check(project({op:'history'},repo).commits.length===0 && project({op:'branches'},repo).branches.length===0,'新仓库没有提交时历史和本地分支返回空列表');
  git('add','--',name);git('commit','-qm','fixture');
  fs.appendFileSync(filePath,'已暂存\n');git('add','--',name);fs.appendFileSync(filePath,'尚未暂存\n');
  fs.writeFileSync(path.join(repo,'new.txt'),'新增');
  const changes=project({op:'status'},repo);
  check(changes.branch==='demo' && changes.entries.some(e=>e.name===name && e.xy==='MM') && changes.entries.some(e=>e.name==='new.txt' && e.xy==='??') &&
    !changes.entries.some(e=>e.name==='alias'||e.name==='.hidden'),'真实 Git 状态区分暂存、未暂存和未跟踪文件，过滤不可见项');
  const diff=staged=>project({op:'diff',staged,name},repo).diff;
  check(diff(true).includes('+已暂存')&&!diff(true).includes('尚未暂存')&&diff(false).includes('+尚未暂存'),'分别读取索引和工作区的差异');
  const child=path.join(repo,'子目录');fs.mkdirSync(child);fs.writeFileSync(path.join(child,'abc'),'初始');
  git('add','--','子目录/abc'); fs.writeFileSync(path.join(child,'abc'),'改动');
  const sub=project({op:'status'},child);
  check(sub.entries.length===1 && sub.entries[0].name==='abc' && project({op:'diff',name:'abc'},child).diff.includes('+改动'),'从仓库子目录打开时只显示子项目中的相对路径');
  check(project({op:'diff',name:'../file'},child).error,'拒绝查看相对项目目录之外的差异');

  // Historical operations run the exact serialized guest scripts. The fixture owns the only
  // repository and every branch, commit, and config entry touched by this test.
  const head=()=>git('rev-parse','HEAD').toString().trim();
  const initial=head(), childGit=req=>project(req,child);
  const rootCommit=project({op:'commit',hash:initial},repo);
  check(!rootCommit.parents.length && rootCommit.entries.length===1 && rootCommit.entries[0].xy==='A' &&
    project({op:'commitDiff',hash:initial,name},repo).diff.includes('+第二行 示例'),'首次提交可查看新增文件，中文和特殊字符按字面量传递');
  git('branch','起点/示例',initial);
  const doc="文档 [一] ' $.txt";
  const childFile=(filename,body)=>fs.writeFileSync(path.join(child,filename),body);
  fs.mkdirSync(path.join(child,'资料'));
  childFile('资料/'+doc,'第一次写入\n'); childFile('资料/.env','不可展示\n');
  childFile('auth.json','不可展示\n'); childFile('cert.pem','不可展示\n');
  childFile('*','按原样匹配星号\n'); childFile('long.txt','甲'.repeat(50000));
  childFile('.gitattributes','*.txt diff=fixture\n'); fs.symlinkSync('abc',path.join(child,'link'));
  git('add','--','子目录');git('commit','-qm','增加子项目 <示例>','-m','正文一\n正文二');
  const added=head(), detail=childGit({op:'commit',hash:added});
  check(detail.hash===added && detail.author==='Local Fixture' && detail.parents[0]===initial && detail.subject==='增加子项目 <示例>' &&
    detail.body==='正文一\n正文二' && Number.isFinite(Date.parse(detail.date)), '提交元数据保留中文标题、多行正文、作者时间和父提交');
  check(detail.entries.length===4 && detail.entries.some(f=>f.name==='资料/'+doc) && detail.skipped===5 &&
    !/\.env|\.gitattributes|auth\.json|cert\.pem|link/.test(JSON.stringify(detail.entries)),'历史文件清单仅列子目录的普通文件，隐藏项、敏感文件和符号链接不显示');
  const branches=childGit({op:'branches'}).branches;
  check(branches[0].current && branches[0].name==='demo' && branches.find(b=>b.name==='起点/示例')?.hash===initial &&
    !childGit({op:'history',tip:initial,offset:0}).commits.length && childGit({op:'history'}).commits.length===1,
    '分支按快照只读浏览，子目录历史排除仅影响上级目录的提交');
  const old=(name,hash=added)=>childGit({op:'commitDiff',hash,name});
  const literal=old('*').diff;
  check(literal.includes('+按原样匹配星号') && !literal.includes('不可展示') && !literal.includes('第一次写入'),'文件名中的通配符不能扩大历史差异范围');
  check(['资料','资料/.env','auth.json','cert.pem','link','../README.md','abc/missing'].every(n=>old(n).error),
    '拒绝目录、隐藏项、链接、越界及不属于该提交的文件差异');
  const large=old('long.txt');
  check(large.truncated && large.diff.length===48000,'历史补丁按 48,000 字符截断并明确标记');
  check(childGit({op:'history',tip:'--help'}).error && childGit({op:'history',offset:-1}).error &&
    childGit({op:'commit',hash:'HEAD~1'}).error && old('abc','bad hash').error,'历史查询只接受完整提交编号和有效页码');

  childFile('资料/'+doc,'内容已改\n');fs.unlinkSync(path.join(child,'*'));
  git('add','--','子目录');git('commit','-qm','修改资料并移除临时文本');
  const modified=head();
  git('config','diff.external','touch diff-driver-ran');
  git('config','diff.fixture.textconv','touch textconv-ran');
  const patch=old('资料/'+doc,modified).diff;
  check(patch.includes('-第一次写入') && patch.includes('+内容已改') && old('*',modified).diff.includes('-按原样匹配星号') &&
    old('*').diff.includes('+按原样匹配星号') && !['diff-driver-ran','textconv-ran'].some(f=>fs.existsSync(path.join(repo,f)) || fs.existsSync(path.join(child,f))),
    '历史补丁按所选提交对比，可查看已删文件，不调用外部差异与文本转换程序');
  git('config','--unset','diff.external');git('config','--unset','diff.fixture.textconv');
  git('switch','-q','-c','预览'); childFile('merge.md','来自预览分支\n');
  git('add','--','子目录/merge.md');git('commit','-qm','添加说明');const feature=head();
  git('switch','-q','demo');git('merge','-q','--no-ff','-m','合并预览','预览');
  const merge=head(), merged=childGit({op:'commit',hash:merge});
  check(childGit({op:'history'}).commits[0].hash===merge && merged.parents.join(' ')===[modified,feature].join(' ') && merged.entries[0].name==='merge.md' &&
    old('merge.md',merge).diff.includes('+来自预览分支'),'合并提交与第一父提交比较，文件列表与单文件补丁一致');

  for(let n=0;n<21;n++) {
    childFile('abc','版本 '+n+'\n');git('commit','-qm','版本 '+n,'--','子目录/abc');
  }
  const firstPage=childGit({op:'history',offset:0});
  childFile('abc','新版本\n');git('commit','-qm','新版本','--','子目录/abc');
  const snapshot=childGit({op:'history',tip:firstPage.tip,offset:20});
  check(firstPage.commits.length===20 && firstPage.more && firstPage.commits[0].subject==='版本 20' &&
    snapshot.commits[0].subject==='版本 0' && !snapshot.more && childGit({op:'history'}).commits[0].subject==='新版本',
    '历史每页 20 条，分支继续提交后翻页使用旧快照，刷新才切换到新版本');
  git('switch','-q','--detach','HEAD');
  const beforeHead=head(), indexPath=path.join(repo,'.git','index'), beforeIndex=fs.readFileSync(indexPath);
  const detached=childGit({op:'branches'});
  check(!detached.branches.some(b=>b.current) && childGit({op:'history',tip:feature}).commits[0].hash===feature &&
    childGit({op:'history'}).tip===beforeHead && head()===beforeHead && fs.readFileSync(indexPath).equals(beforeIndex),
    '分离 HEAD 时查看其他分支历史，不切换分支或改动 Git 索引');
} finally { fs.rmSync(work,{recursive:true,force:true}); }
console.log('ALL PASS',count);
