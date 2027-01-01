#!/usr/bin/env node
/** Offline, single-file tour. No WebView, filesystem, credentials, or model provider.
 * Demo data is injected only here. None of this file is part of the Android package. */
const fs = require('node:fs');
const path = require('node:path');
const release = require('../version.json');
const [, , requestedOutput, version = release.version, code = String(release.versionCode)] = process.argv;
if (!/^\d+\.\d+\.\d+(-[A-Za-z0-9._-]+)?$/.test(version) || !/^[1-9]\d*$/.test(code)) {
  throw new Error('Usage: node tools/make-demo.js [output.html] [version versionCode]');
}

function demo(version, versionCode) {
  const sample = {
    '': ['src/', 'test/', 'README.md', 'package.json'],
    src: ['app.js', 'colors.css'],
    test: ['app.test.js'],
    'src/app.js': 'export function total(items) {\n  if (!items.length) return;\n  return items.reduce((n, item) => n + item.amount, 0);\n}',
    'src/colors.css': ':root {\n  --accent: #095a48;\n  --surface: #fcfdfb;\n}',
    'test/app.test.js': "import { total } from '../src/app.js';\nimport assert from 'node:assert/strict';\nassert.equal(total([]), 0);",
    'README.md': '# 示例项目\n\n计算订单金额总和。测试覆盖空数组。',
    'package.json': '{\n  "name": "example",\n  "type": "module",\n  "scripts": { "test": "node --test" }\n}',
  };
  const catalogs = { codex:[
    {id:'model',currentValue:'演示模型',options:[
      {value:'演示模型',name:'GPT-6.3-Astra'},
      {value:'快速演示',name:'GPT-6.2-Sol'},
      {value:'demo-6.2-astra',name:'GPT-6.2-Astra'},
      {value:'demo-6.1-terra',name:'GPT-6.1 Terra'},
      {value:'demo-6.1-sol',name:'GPT-6.1-Sol'},
      {value:'demo-6-luna',name:'GPT-6-Luna'},
    ]},
    {id:'reasoning_effort',currentValue:'high',options:['light','medium','high','xhigh','max','ultra','persistent'].map(value=>({value}))},
    {id:'mode',category:'mode',currentValue:'default',options:[
      {value:'read-only',name:'只读分析',description:'查看文件和代码，不修改工作区。'},
      {value:'default',name:'工作区可写',description:'可修改当前项目，超出工作区时询问。'},
      {value:'agent-full-access',name:'完全权限',description:'可跨目录修改文件和执行命令，无需逐次确认。'},
    ]},
  ], antigravity:[
    {id:'variant',category:'model',currentValue:'demo-a',options:[{group:'示例',options:[
      {value:'demo-a',name:'反重力示例 A',description:'仅演示模型切换'},
      {value:'demo-b',name:'反重力示例 B',description:'仅演示推理档位'}]}]},
    {id:'budget',category:'thought_level',currentValue:'low',options:[{value:'low'},{value:'high'}]},
  ]};
  const initialSource = sample['src/app.js'];
  const staged = {...sample};
  staged['src/app.js']=sample['src/app.js'].replace('  if (!items.length) return;\n','');
  const baseline={...staged, 'test/app.test.js':sample['test/app.test.js'].split('\n')[0]};
  // The two branches point at immutable snapshots. Editing the example working tree cannot
  // rewrite historical patches or change the branch selected by the example checkout.
  const first='173bc17a'.repeat(5), main='5daba302'.repeat(5), checkout='843b8fea'.repeat(5);
  const v1=baseline['src/app.js'].replace('item.amount, 0','item.amount');
  const commits=[
    {hash:checkout,parents:[main],subject:'空订单的总额默认为 0',author:'林一',date:'2026-11-09T13:40:00+08:00',
      body:'给 reduce 提供初始值，避免空数组抛出异常。',changes:{'src/app.js':[v1,baseline['src/app.js']]}},
    {hash:main,parents:[first],subject:'增加界面配色和订单项目说明',author:'陈雨',date:'2026-11-08T16:00:00+08:00',
      body:'补充示例项目的使用说明。',changes:{'README.md':[null,baseline['README.md']],'src/colors.css':[null,baseline['src/colors.css']]}},
    {hash:first,parents:[],subject:'初始化订单计算器',author:'林一',date:'2026-11-06T10:15:00+08:00',body:'',
      changes:{'src/app.js':[null,v1],'test/app.test.js':[null,baseline['test/app.test.js']],'package.json':[null,baseline['package.json']]}}
  ];
  function diff(name,from,to) {
    const left=from===null?[]:from.split('\n'),right=to.split('\n');
    const out=['diff --git a/'+name+' b/'+name,'--- '+(from===null?'/dev/null':'a/'+name),'+++ b/'+name,
      '@@ -'+(left.length?1:0)+','+left.length+' +1,'+right.length+' @@'];
    while (left.length || right.length) {
      if (left[0]===right[0]) {out.push(' '+left.shift());right.shift();}
      else if (!left.length || (right.length && left.includes(right[1]))) out.push('+'+right.shift());
      else out.push('-'+left.shift());
    }
    return {diff:out.join('\n'),truncated:false};
  }
  const versions=Object.create(null);
  const revision=file=>'demo-rev-'+(versions[file]||0);
  function workspace(req,base) {
    if (Array.isArray(req)) {
      const [file,offset,filter]=req;
      const entry=Object.hasOwn(sample,file) && sample[file];
      if (Array.isArray(entry)) {
        const matches=entry.filter(s=>s.toLowerCase().includes(filter.toLowerCase()));
        return {entries:matches.slice(offset,offset+100).map(s=>({dir:s.endsWith('/'),name:s.replace(/\/$/,'')})),total:matches.length};
      }
      return typeof entry==='string' ? {body:entry,revision:revision(file)} : {error:'示例中不存在这个文件'};
    }
    const dir=base.slice(6), prefix=dir?dir+'/':'', file=prefix+req.name;
    const docs=Object.keys(sample).filter(p=>p && p.startsWith(prefix));
    if (req.op==='checkDir') return Object.hasOwn(sample,file) && Array.isArray(sample[file])?
      {directory:true}:{error:'示例目录不存在，刷新页面后新建的示例目录会重置'};
    if (req.op==='status') {
      const entries=docs.filter(name=>typeof sample[name]==='string').map(name=>({
        name:name.slice(prefix.length),xy:!Object.hasOwn(staged,name)?'??':(staged[name]===baseline[name]?' ':'M')+(sample[name]===staged[name]?' ':'M')
      })).filter(e=>e.xy!=='  ');
      return {entries,branch:'example/checkout'};
    }
    if (req.op==='diff') return diff(req.name,(req.staged?baseline:staged)[file],(req.staged?staged:sample)[file]);
    if (req.op==='branches') return {branches:[{name:'example/checkout',hash:checkout,current:true},{name:'main',hash:main,current:false}],more:false};
    if (req.op==='history') {
      const tip=req.tip || checkout, at=commits.findIndex(c=>c.hash===tip), offset=req.offset || 0;
      if (at<0) return {error:'示例分支不存在'};
      const rows=commits.slice(at).filter(c=>Object.keys(c.changes).some(k=>k.startsWith(prefix)));
      return {tip,commits:rows.slice(offset,offset+20).map(({hash,subject,author,date})=>({hash,subject,author,date})),more:rows.length>offset+20};
    }
    if (req.op==='commit' || req.op==='commitDiff') {
      const commit=commits.find(c=>c.hash===req.hash);
      if (!commit) return {error:'示例提交不存在'};
      const {changes,...metadata}=commit;
      if (req.op==='commitDiff') return Object.hasOwn(changes,file)?diff(req.name,...changes[file]):{error:'文件没有改动'};
      const entries=Object.keys(changes).filter(k=>k.startsWith(prefix)).map(k=>({name:k.slice(prefix.length),xy:changes[k][0]===null?'A':'M'}));
      return {...metadata,entries,skipped:0};
    }
    if (req.op==='mkdir' || req.op==='write') {
      if (!Array.isArray(sample[dir]) || !visibleWorkspaceName(req.name)) return {error:'无效的示例路径'};
      if (!req.revision && Object.hasOwn(sample,file)) return {error:'已有同名文件或目录，未覆盖'};
      if (req.revision && revision(file)!==req.revision) return {error:'示例文件已更改'};
      if (!req.revision) sample[dir].push(req.name+(req.op==='mkdir'?'/':''));
      sample[file]=req.op==='mkdir'?[]:req.content;
      versions[file]=(versions[file]||0)+1;
      return {saved:true};
    }
    if (req.op==='search') {
      const hits=[],q=req.q.toLowerCase();
      for (const key of docs) {
        const name=key.slice(prefix.length),dir=Array.isArray(sample[key]);
        if (req.byName) {if (name.split('/').pop().toLowerCase().includes(q)) hits.push({name,dir});}
        else if (!dir) sample[key].split('\n').forEach((s,i)=>{if(s.toLowerCase().includes(q))hits.push({name,line:i+1,snippet:s.trim()});});
      }
      return {hits:hits.slice(0,80),files:docs.filter(k=>typeof sample[k]==='string').length,partial:hits.length>80};
    }
    return {error:'离线演示不支持这项操作'};
  }
  let sessionId = '', cwd = '/root', n = 0, stream, tick, pending = '', engine = 'codex';
  const profile={id:'offline-example',name:'离线示例渠道',model:'demo/writer',protocol:'chat',unlocked:true,base:'https://example.invalid/v1'};
  const choices=[profile.model,'demo/planner','demo/reader','demo/editor','demo/tutor','demo/reviewer'];
  let channel='', channelModel='';
  const probes=new Map();
  let connectionId='', localId='', turnId='', busy=false, ready=false;
  const event = (kind,value) => window.onNative('acp',kind,JSON.stringify(value),connectionId);
  const update = data => event('acp_update',{sessionId,mobileTurn:turnId,update:data});
  const reset = () => {clearInterval(stream);clearTimeout(tick);pending='';busy=false;};
  const done = stopReason => {reset();event('acp_done',{mobileTurn:turnId,stopReason});};
  const start = (id,folder = '/root',target='codex',service='',model='') => {
    if (busy) return 'busy';
    if (target!=='direct' && !Object.hasOwn(catalogs,target)) return 'unsupported';
    reset();cwd=folder;engine=target;ready=false;localId='';turnId='';
    channel=service;channelModel=model;
    sessionId=id || 'demo-'+Date.now()+'-'+(++n);
    const connection=connectionId='demo-connection-'+(++n);
    if (engine==='direct') {ready=true;return 'ready';}
    setTimeout(()=>{
      if(connection!==connectionId)return;
      ready=true;event('acp_ready',{engine,configOptions:catalogs[engine]});
    },80);
    return 'starting';
  };
  function answer(text) {
    let offset = 0;
    stream = setInterval(()=>{
      update({sessionUpdate:'agent_message_chunk',content:{type:'text',text:text.slice(offset,offset+5)}});
      offset+=5;
      if (offset>=text.length) done('end_turn');
    },75);
  }
  const report = '### 空数组没有返回数值\n\n示例项目里的 `total([])` 会提前返回 `undefined`。可以保留 `reduce` 的初始值，统一处理空数组和非空数组。\n\n```js\nexport function total(items) {\n  return items.reduce(\n    (n, item) => n + item.amount, 0\n  );\n}\n```\n\n以上为演示数据，未实际运行命令或修改文件。';
  window.Codex = {
    prefs:()=>null,
    info:()=>JSON.stringify({version,versionCode,root:'/root',demo:true}),
    acpState:()=>JSON.stringify({sessionId,cwd,engine,channel,channelModel,connectionId,localId,turnId,ready,busy,closed:!connectionId,auth:'unknown'}),
    channelList:()=>JSON.stringify([profile]),
    probeChannel:(requestId,action,id,base,model)=>{
      if (id!==profile.id) return '请选用离线示例渠道';
      const scope=action==='test' && model?'model':'catalog';
      const timer=setTimeout(()=>{
        probes.delete(requestId);
        const found=choices.includes(model);
        const result={requestId,action,id,scope,ok:true,unlocked:true,models:choices,found};
        if (scope==='model' && !found) Object.assign(result,{ok:false,error:'离线示例只支持目录中的模型，请先拉取并选择。'});
        window.onNative('channel','probe',JSON.stringify(result));
      },420);
      probes.set(requestId,timer);
      return 'started';
    },
    cancelChannelProbe:id=>{clearTimeout(probes.get(id));probes.delete(id);return 'ok';},
    openChannel:(dir,id,service,model,restricted,target)=>{
      if(service!==profile.id || !choices.includes(model) || restricted || !['direct','codex'].includes(target))return 'invalid';
      return start(id,dir,target,service,model);
    },
    directPrompt:(connection,local,turn,text,history)=>{
      if(!ready || busy || connection!==connectionId || engine!=='direct' || (localId && localId!==local))return '-1';
      const payload=JSON.parse(history);
      if(payload.model!==channelModel || payload.session!==sessionId || payload.channel!==channel || payload.local!==local)return '-1';
      localId=local;turnId=turn;busy=true;
      const explain=/解释|概念/.test(text) || channelModel==='demo/tutor';
      const title=explain?'用例子解释一个概念':'一份简短的写作计划';
      const content=explain?'| 步骤 | 做法 |\n| --- | --- |\n| 描述 | 用一句话说明含义 |\n| 举例 | 联系一个熟悉的场景 |\n| 验证 | 想一个相反的例子 |':
        '| 阶段 | 要做的事 | 时间 |\n| --- | --- | ---: |\n| 准备 | 明确主题和读者 | 5 分钟 |\n| 起草 | 写出三个要点 | 15 分钟 |\n| 修改 | 检查逻辑和用词 | 10 分钟 |';
      answer('### '+title+'\n\n'+content+'\n\n- [x] 确定方向\n- [ ] 补充一个例子\n\n> 离线示例 · 本轮包含 '+payload.turns.length+' 轮历史。没有联网。');
      return String(++n);
    },
    acpStart:()=>start(), acpNewSession:()=>start(), acpResume:id=>start(id),
    acpEngine:(dir,id,target)=>start(id,dir,target),
    acpProject:(dir,id)=>start(id,dir), execIn:(cmd,base)=>window.Codex.exec(cmd,base),
    acpConfigure:(connection,id,value)=>{
      const option=catalogs[engine].find(o=>o.id===id);
      if (!ready || busy || connection!==connectionId || !option ||
          !option.options.flatMap(o=>o.options || [o]).some(o=>o.value===value))return 'noop';
      setTimeout(()=>{
        if(connection!==connectionId)return;
        option.currentValue=value;event('acp_config',{configOptions:catalogs[engine]});
      },60);
      return 'sent';
    },
    acpPromptFor:(connection,local,turn,text)=>{
      if(engine==='direct' || !connection || connection!==connectionId || busy || (localId && local!==localId))return '-1';
      localId=local;turnId=turn;busy=true;
      const id=String(++n);
      tick=setTimeout(()=>{
        if (/运行.*测试/.test(text) && !text.includes('先只读')) {
          pending='demo-'+id;
          event('acp_permission',{requestId:pending,title:'示例项目测试（仅演示）',command:'npm test',timeoutSeconds:60});
          tick=setTimeout(()=>{event('acp_permission_clear',{requestId:pending,reason:'timeout'});done('cancelled');},60000);
        } else if (text.includes('检查当前工作区') && text.includes('Git 改动')) {
          update({sessionUpdate:'agent_thought_chunk',content:{type:'text',text:'核对示例改动和空订单的测试预期…'}});
          tick=setTimeout(()=>{
            update({sessionUpdate:'tool_call',toolCallId:'diff-'+id,title:'src/app.js',kind:'read',status:'completed',
              content:[{type:'text',text:sample['src/app.js']}]});
            update({sessionUpdate:'tool_call',toolCallId:'case-'+id,title:'test/app.test.js',kind:'read',status:'in_progress'});
            tick=setTimeout(()=>{
              update({sessionUpdate:'tool_call_update',toolCallId:'case-'+id,status:'completed',
                content:[{type:'text',text:sample['test/app.test.js']}]});
              answer(sample['src/app.js']===initialSource ?
                '示例中，`src/app.js` 遇到空订单会提前返回。测试期望 **0**，实际得到 `undefined`。删除提前返回这行即可。' :
                '已对照本页示例和空订单测试。文件已编辑，离线演示不会执行代码。');
            },900);
          },700);
        } else if (/读懂|项目结构/.test(text)) {
          answer('### 订单金额计算器\n\n这是本地演示用的小项目。\n\n- `src/app.js` 负责计算订单总额。\n- `test/app.test.js` 检查空订单的返回值。\n- `package.json` 里定义了测试命令。\n\n点右上角的 **全部功能** 可搜索项目、查看代码改动，或选择消息导出。');
        } else {
          update({sessionUpdate:'tool_call',toolCallId:'t'+id,title:'查看示例 src/app.js',status:'completed',content:[{type:'text',text:sample['src/app.js']}]});
          update({sessionUpdate:'tool_call',toolCallId:'s'+id,title:'对照示例测试',status:'completed',content:[{type:'text',text:sample['test/app.test.js']}]});
          answer(sample['src/app.js'].includes('if (!items.length) return;') ? report : '已读取你编辑的示例文件。\n\n离线演示可以编辑本页的示例项目，刷新页面后文件会重置。没有执行真实命令。');
        }
      },280);
      return ready?id:'queued';
    },
    acpPermission:(id,allow)=>{
      if (id!==pending) return false;
      clearTimeout(tick);pending='';
      if (!allow) answer('你拒绝了这次示例操作。没有执行任何命令。');
      else {
        const source=sample['src/app.js'];
        const fixed=source===staged['src/app.js'], original=source===initialSource;
        update({sessionUpdate:'tool_call',toolCallId:'test-'+id,title:'示例测试结果 · 未执行命令',status:'completed',
          content:[{type:'text',text:original?'total([])\n预期 0，示例返回 undefined':fixed?'total([])\n示例返回 0':'你已编辑示例。离线模式不会运行代码。'}]});
        answer(original?report:fixed?'### 已移除提前返回\n\n当前文件与示例修复版相同。`total([])` 会使用初始值 `0`。\n\n这是文件对照结果，未执行真实命令。':'已读取编辑后的示例。离线演示不会运行自定义代码。');
      }
      return true;
    },
    acpCancel:()=>{done('cancelled');return 'sent';},
    acpStop:()=>{reset();connectionId='';ready=false;},
    exec:(cmd,base='/root')=>{
      const id='demo-'+(++n);
      setTimeout(()=>{
        if (cmd.startsWith('exec /opt/node/bin/node -e ')) {
          const encoded=cmd.split("'").at(-2);
          const req=JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))));
          const payload=workspace(req,base);
          window.onNative(id,'out',JSON.stringify(payload));window.onNative(id,'exit','0');
        } else {
          window.onNative(id,'out','离线演示无法运行终端命令或登录。');window.onNative(id,'exit','1');
        }
      },120);
      return id;
    },
    kill:()=>{},
    mcpList:()=>{
      const mask=v=>!v?'':v.length<=6?'••••':v.slice(0,3)+'•••'+v.slice(-4);
      const demoMcp=window.__demoMcp||(window.__demoMcp=[
        {target:'codex',name:'context7',transport:'stdio',enabled:true,command:'npx',args:['-y','@upstash/context7-mcp'],url:'',env:{CONTEXT7_API_KEY:'demo-key-1234'},headers:{}},
        {target:'antigravity',name:'filesystem',transport:'stdio',enabled:true,command:'npx',args:['-y','@modelcontextprotocol/server-filesystem','/root'],url:'',env:{},headers:{}},
      ]);
      const toView=s=>({target:s.target,name:s.name,transport:s.transport,enabled:s.enabled!==false,command:s.command||'',args:s.args||[],url:s.url||'',
        envKeys:Object.entries(s.env||{}).map(([key,v])=>({key,masked:mask(v),hasValue:!!v})),
        headerKeys:Object.entries(s.headers||{}).map(([key,v])=>({key,masked:mask(v),hasValue:!!v}))});
      return JSON.stringify({ok:true,codexPath:'/root/.codex/config.toml',antigravityPath:'/root/.gemini/antigravity/mcp_config.json',servers:demoMcp.map(toView)});
    },
    mcpUpsert:(target,name,specJson)=>{
      const demoMcp=window.__demoMcp||(window.__demoMcp=[]);
      const spec=JSON.parse(specJson||'{}');
      const idx=demoMcp.findIndex(x=>x.target===target && x.name===name);
      const prev=idx>=0?demoMcp[idx]:null;
      const keep=(m,ks,old)=>{const o={};(ks||[]).forEach(k=>{if(old&&old[k])o[k]=old[k];});Object.assign(o,m||{});return o;};
      const rec={target,name,transport:spec.transport==='http'?'http':'stdio',enabled:spec.enabled!==false,
        command:spec.command||'',args:spec.args||[],url:spec.url||'',
        env:keep(spec.env,spec.keepEnvKeys,prev?.env),headers:keep(spec.headers,spec.keepHeaderKeys,prev?.headers)};
      if (idx>=0) demoMcp[idx]=rec; else demoMcp.push(rec);
      return JSON.stringify({ok:true});
    },
    mcpToggle:(target,name,enabled)=>{
      const item=(window.__demoMcp||[]).find(x=>x.target===target && x.name===name);
      if (!item) return JSON.stringify({ok:false,error:'未找到该 MCP 服务器'});
      item.enabled=!!enabled; return JSON.stringify({ok:true});
    },
    mcpDelete:(target,name)=>{
      const list=window.__demoMcp||[];
      const idx=list.findIndex(x=>x.target===target && x.name===name);
      if (idx<0) return JSON.stringify({ok:false,error:'未找到该 MCP 服务器'});
      list.splice(idx,1); return JSON.stringify({ok:true});
    },
    mcpSync:(from,to,name)=>{
      const list=window.__demoMcp||[];
      const src=list.find(x=>x.target===from && x.name===name);
      if (!src) return JSON.stringify({ok:false,error:'源引擎中不存在该 MCP 服务器'});
      const copy=JSON.parse(JSON.stringify(src)); copy.target=to;
      const idx=list.findIndex(x=>x.target===to && x.name===name);
      if (idx>=0) list[idx]=copy; else list.push(copy);
      return JSON.stringify({ok:true});
    },
    sshList:()=>{
      const list=window.__demoSsh||(window.__demoSsh=[
        {id:'demo-mac',name:'示例开发机',host:'192.168.1.42',port:22,user:'dev',authType:'key',hasKey:true,keyFingerprint:'SHA256:demo0011…aabbcc',remoteWorkdir:'~/workspace',remoteAgent:'codex',updatedAt:Date.now()},
      ]);
      return JSON.stringify({ok:true,hosts:list});
    },
    sshUpsert:s=>{
      const list=window.__demoSsh||(window.__demoSsh=[]);
      const o=JSON.parse(s||'{}');
      const id=o.id||'demo-'+(++n);
      const idx=list.findIndex(x=>x.id===id);
      const prev=idx>=0?list[idx]:null;
      const hasKey=o.clearKey?false:(!!o.privateKey||!!prev?.hasKey);
      const rec={id,name:o.name||(o.user+'@'+o.host),host:o.host,port:Number(o.port)||22,user:o.user,authType:o.authType||'key',
        hasKey,keyFingerprint:hasKey?(prev?.keyFingerprint||'SHA256:demo9988…ffeedd'):'',
        remoteWorkdir:o.remoteWorkdir||'~',remoteAgent:o.remoteAgent||'codex',updatedAt:Date.now()};
      if (idx>=0) list[idx]=rec; else list.push(rec);
      return JSON.stringify({ok:true,host:rec});
    },
    sshDelete:id=>{
      const list=window.__demoSsh||[];
      const idx=list.findIndex(x=>x.id===id);
      if (idx<0) return JSON.stringify({ok:false,error:'未找到主机'});
      list.splice(idx,1); return JSON.stringify({ok:true,deleted:id});
    },
    sshProbe:id=>{
      const job='demo-ssh-'+(++n);
      setTimeout(()=>{
        window.onNative(job,'out','MOSSTERM_SSH_OK');
        window.onNative(job,'out','Linux 6.8 x86_64 (离线演示)');
        window.onNative(job,'out','AGENT:codex');
        window.onNative(job,'exit','0');
      },120);
      return job;
    },
    sshExec:(id,cmd)=>{
      const job='demo-ssh-'+(++n);
      setTimeout(()=>{
        window.onNative(job,'out','[离线演示] 模拟远端输出：'+cmd);
        window.onNative(job,'exit','0');
      },120);
      return job;
    },
    openSshSession:(hostId,eng)=>{
      const host=(window.__demoSsh||[]).find(x=>x.id===hostId);
      if (!host) return 'invalid';
      reset(); engine=eng==='antigravity'?'antigravity':'codex'; channel=''; channelModel=''; cwd='/root';
      connectionId='demo-ssh-conn-'+(++n); sessionId='demo-ssh-sid-'+n; ready=false;
      setTimeout(()=>{
        ready=true;
        event('acp_ready',{engine,sshHostId:host.id,sshHostLabel:host.name,sshRemoteWorkdir:host.remoteWorkdir||'~',configOptions:catalogs[engine]||catalogs.codex});
      },80);
      return 'starting';
    },
    translateThought:(reqId,channelId,text)=>{
      setTimeout(()=>{
        window.onNative('translate','result',JSON.stringify({
          requestId:reqId, ok:true,
          text:'[离线演示译文] 正在分析当前代码结构与边界条件，准备制定最小改动方案。'
        }));
      },120);
      return 'started';
    },
  };
}
const base=path.resolve(process.env.WEB_ASSETS || path.join(__dirname,'../src/www'));
const read = name=>fs.readFileSync(path.join(base,name),'utf8');
const html = read('index.html')
  .replace('<title>MossTerm</title>', `<title>MossTerm ${version} · 离线演示</title><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; form-action 'none'">`)
  .replace('<link rel="stylesheet" href="app.css">',()=>`<style>${read('app.css')}
    .demo-tag { flex:none; width:44px; line-height:1.2; text-align:center; font-size:11px; color:var(--hint) }
    .top #btnDrawer:has(+ .demo-tag) { margin-right:0 }
    @media(max-width:356px){.demo-tag{width:40px;font-size:10px}}
    #btnLogin,.term-actions,#authTitle,#authDetail { display:none!important }
    .account:after { content:'离线演示 · 所有回复、模型和文件均为示例'; color:var(--hint); font-size:13px }
  </style>`)
  .replace('<link rel="stylesheet" href="motion.css">',()=>'<style>'+read('motion.css')+'</style>')
  .replace('<link rel="stylesheet" href="picker.css">',()=>'<style>'+read('picker.css')+'</style>')
  .replace('<link rel="stylesheet" href="hive.css">',()=>'<style>'+read('hive.css')+'</style>')
  .replace('<link rel="stylesheet" href="vscreen.css">',()=>'<style>'+read('vscreen.css')+'</style>')
  .replace('<link rel="stylesheet" href="mcp.css">',()=>'<style>'+read('mcp.css')+'</style>')
  .replace('<link rel="stylesheet" href="ssh.css">',()=>'<style>'+read('ssh.css')+'</style>')
  .replace('<link rel="stylesheet" href="plugins.css">',()=>'<style>'+read('plugins.css')+'</style>')
  .replace('<link rel="stylesheet" href="workbench.css">',()=>'<style>'+read('workbench.css')+'</style>')
  .replace('<button class="brand" id="btnEngine"', '<span class="demo-tag">离线演示</span><button class="brand" id="btnEngine"')
  .replace('Antigravity · Google 登录','Antigravity · 离线示例')
  .replace('<div class="engine-actions">','<div class="note">离线演示仅模拟切换，无需登录或联网。</div><div class="engine-actions">')
  .replace('src="studio.svg"', 'src="data:image/svg+xml;base64,' + Buffer.from(read('studio.svg')).toString('base64') + '"')
  .replace('src="chat.svg"', 'src="data:image/svg+xml;base64,' + Buffer.from(read('chat.svg')).toString('base64') + '"')
  .replace('<script src="conversation.js"></script>',()=>`<script>(${demo.toString()})(${JSON.stringify(version)},${Number(code)});</script><script>${read('conversation.js')}</script>`)
  .replace(/<script src="(art|workspace|project|workbench|library|plugins|mcp|ssh|picker|hive|vscreen|app)\.js"><\/script>/g,(_,f)=>`<script>${read(f+'.js')}</script>`);
const output = requestedOutput || path.resolve(__dirname,'../out',`MossTerm-${version}-demo.html`);
fs.mkdirSync(path.dirname(output),{recursive:true});fs.writeFileSync(output,html);
console.log(output);
