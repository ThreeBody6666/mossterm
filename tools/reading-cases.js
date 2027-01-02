// Run in the isolated, reduced-motion session from test-motion.js.
module.exports = async function readingCases(page,check,capture) {
  const frame=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
  const run=fn=>page.evaluate(fn);
  await page.setViewportSize({width:320,height:650});
  await page.fill('#inp','运行项目检查');
  await page.tap('#btnSend');
  await run(()=>{
    for (const toolCallId of ['a','b']) upsertAcpTool({toolCallId,kind:'execute',title:'shell',status:'in_progress'});
    upsertAcpTool({toolCallId:'a',status:'completed',rawOutput:{exitCode:1,stderr:'error'}});
  });
  await frame();
  check(await run(()=>$('.turn-status.live').textContent.includes('执行中') && $('.tool-st.bad') &&
    $('.tool-exit.bad').textContent==='exit 1'),'并行工具保留执行状态，非零退出码标记失败');
  await run(()=>{
    upsertAcpTool({toolCallId:'b',status:'completed',rawOutput:{exitCode:0}});
    appendChunk('说明文字。\n\n~~~python\nprint("'+ 'Hello '.repeat(30));
  });
  await frame();
  await run(()=>{
    window.reading={p:$('.assistant .mbody p'),pre:$('.code pre'),wrap:$('[data-action=wrapCode]')};
    reading.pre.scrollLeft=50;
    reading.wrap.focus({preventScroll:true});
    const range=document.createRange();
    range.selectNodeContents(reading.p);
    getSelection().removeAllRanges();getSelection().addRange(range);
    appendChunk('MossTerm")\n~~~\n\n测试通过');
  });
  await frame();
  check(await run(()=>reading.pre===$('.code pre') && reading.pre.scrollLeft===50 &&
    reading.p.isConnected && getSelection().toString()==='说明文字。' && document.activeElement===reading.wrap),
    '流式续写保留选区、焦点、代码块和横向位置');
  await page.tap('[data-action=wrapCode]');
  check(await run(()=>reading.wrap.getAttribute('aria-pressed')==='true' &&
    reading.pre.scrollWidth<=reading.pre.clientWidth+1 && $('.code .bar').scrollWidth<=$('.code').clientWidth+1),
    '窄屏代码可换行，操作栏没有横向溢出');
  await run(()=>appendChunk('\n\n分段显示。'.repeat(60)));
  await frame();
  await run(()=>{ $('#feed').scrollTop=90; });
  await frame();
  await run(()=>appendChunk('\n\n又一段'));
  await frame();
  check(await run(()=>{
    const j=$('#jump').getBoundingClientRect(), f=$('#feed').getBoundingClientRect();
    return $('#jump').classList.contains('unread') && $('#feed').scrollTop===90 &&
      j.left >= f.left + f.width * 0.45 && j.right <= f.right;
  }), '上翻后出现右侧新内容提示，不遮挡居中正文且不强制滚动');
  check(await run(()=>{
    const first = window.onSystemBack();
    const toastShown = $('#toast').textContent.includes('再按一次');
    const second = window.onSystemBack();
    return first === true && toastShown && second === false;
  }), '回复进行中首次系统返回弹出提示并保留任务，二次确认才退出');
  await capture('reading');
  await page.tap('#jump');await frame();
  check(await run(()=>stickBottom && !$('#jump').classList.contains('unread')),'回到底部后清除提示并恢复跟随');
  await run(()=>lab.done('。'));await frame();
  check(await run(()=>$('.step-group:not([open]) .step-bad') && reading.wrap.isConnected &&
    reading.pre.closest('.wrap') && $$('.assistant .macts').length===1),'结束仅收起过程，保留换行状态并显示失败次数');
  await run(()=>$('.assistant [data-action=star]').click());await frame();
  check(await run(()=>reading.pre.isConnected && $('.assistant [data-action=star]').getAttribute('aria-pressed')==='true'),
    '收藏保留代码控件');
  await run(()=>{window.killed=[];Codex.kill=id=>killed.push(id);Workbench.go('checks');});
  const before=await run(()=>lab.jobs.length);
  await page.tap('#probeLocal');
  const local=await run(()=>lab.jobs.at(-1));
  check(local.includes('TemporaryDirectory') && local.includes('codex-code-mode-host') &&
    !local.includes('curl') && await run(()=>$('#probeNetwork').disabled),'工具自检只跑固定本机命令');
  await run(()=>{
    const id=String(lab.jobs.length);
    onNative(id,'out','other output');
    onNative(id,'err','moss:python:ok');
    for (const name of ['cli','host','git','node']) onNative(id,'out','moss:'+name+':ok');
    onNative(id,'out','moss:python:bad');onNative(id,'exit','0');
  });
  check(await run(()=>$('#probeStatus').textContent.includes('4 / 5') &&
    $('[data-check=python]').dataset.state==='bad' && !$('#workBody').textContent.includes('other output')),
    '仅识别规定回执，失败项给出对应建议');
  await capture('checks');
  await page.tap('#probeNetwork');await page.tap('#probeNetwork');
  await run(()=>{const id=String(lab.jobs.length);onNative(id,'out','moss:https:ok');onNative(id,'exit','0');});
  check(await run(()=>killed.length===1 && $('#networkStatus').textContent==='已停止' && $('#probeStatus').textContent.includes('4 / 5') &&
    $('[data-check=https]').dataset.state==='idle'),'取消联网检查后忽略迟到的回执');
  await page.tap('#probeLocal');await page.tap('#workClose');
  check(await run(()=>killed.length===2 && lab.prompts.length===1 && !panel && !state.busy) &&
    await run(()=>lab.jobs.length)===before+3,'退出自检回收任务，不额外触发模型');
  await page.setViewportSize({width:375,height:833});
  await page.fill('#inp','验证连续工具回执');
  await page.tap('#btnSend');
  await run(()=>{
    appendChunk('检查工具的执行情况。');
    for (let i=0;i<6;i++) {
      const cmd = i ? 'git diff --stat' : "python3 -c 'if True:\n    print(42)'";
      upsertAcpTool({toolCallId:'cmd'+i,kind:'execute',status:'completed',
        rawInput:{command:'/bin/bash -c "'+cmd+'"',commandActions:[{command:cmd}]},rawOutput:{stdout:'42\n',exitCode:0}});
    }
    upsertAcpTool({toolCallId:'web',kind:'fetch',title:'webSearch',status:'in_progress',rawInput:{type:'webSearch',query:''}});
    upsertAcpTool({toolCallId:'web',status:'in_progress',rawOutput:{type:'webSearch',query:'Python tempfile',
      action:{type:'search',queries:['Python tempfile','TemporaryDirectory']},startedAtMs:1000,completedAtMs:1700}});
  });
  await frame();
  check(await run(()=>{
    const rows=$$('#feed > .activity');
    return rows.length===7 && rows.at(-1).getBoundingClientRect().bottom - rows[0].getBoundingClientRect().top<=230 &&
      getComputedStyle($('.commentary')).fontSize==='14px' && $('#composer').offsetHeight<=86 &&
      $('#modelLabel').scrollWidth <= $('#modelLabel').clientWidth+1;
  }),'默认阅读比例下 7 项连续调用不超过 230px，输入栏完整显示模型名');
  await run(()=>lab.done('详见 [Python 文档](https://docs.python.org/3/library/tempfile.html)。'));
  await frame();
  const group=page.locator('.step-group').last();
  await group.locator('summary').tap();
  await group.locator('.tool-h').last().tap();
  await frame();
  check(await run(()=>{
    const row=$$('.activity').at(-1);
    return $('.tool-sum',row).textContent==='Python tempfile' && $$('.tool-query',row).length===2 &&
      $('.tool-source-label',row).textContent==='回答中的链接' && $('.tool-web a',row).host==='docs.python.org' &&
      $('.tool-dur',row).textContent==='700ms' && $('.tool-out',row).hidden &&
      row.getBoundingClientRect().bottom<=$('#feed').getBoundingClientRect().bottom;
  }),'按原生搜索回执显示查询和耗时，区分回答中的链接，展开后详情完整可见');
  check(await run(()=>{
    const t=newTool();
    mergeAcpTool(t,{kind:'fetch',status:'completed',rawInput:{type:'webSearch',query:'Example'},rawOutput:{results:[
      {url:'javascript:alert(1)'},{url:'data:text/html,hello'},{url:'https://foo:bar@example.org/'},
      {url:'https://example.org/',title:'<b>source</b>'},{url:'https://example.org/'}
    ]}});
    const box=document.createElement('div');
    renderWebReceipt(box,t);
    return $('.tool-query',box).textContent==='Example' && $$('a',box).length===1 && $('a',box).host==='example.org' && !$('small b',box) &&
      $('small',box).textContent==='<b>source</b>' && $('.tool-source-label',box).textContent==='工具返回的来源';
  }),'来源链接限定为无凭据的 HTTP(S)，标题仅作文本并去重');
  await page.setViewportSize({width:320,height:710});
  await run(()=>{
    const t=newTool();
    mergeAcpTool(t,{kind:'fetch',status:'completed',rawOutput:{type:'webSearch',
      query:'site:docs.python.org/zh-cn/3/library/tempfile.html tempfile',
      sources:Array.from({length:6},(_,i)=>({url:'https://docs.python.org/3.'+(10+i)+'/library/tempfile.html',
        title:'tempfile — Generate temporary files and directories — Python documentation'}))}});
    renderWebReceipt($$('.activity .tool-web').at(-1),t);
  });
  const more=group.locator('.tool-more');
  check(await run(()=>{
    const box=$$('.activity .tool-b').at(-1);
    return box.scrollWidth<=box.clientWidth+1 && $$('.tool-web > a',box).length===2 &&
      $('.tool-more:not([open])',box) && $$('.tool-more a',box).length===4;
  }),'320px 长搜索标题不撑宽卡片，首屏显示两条来源');
  await more.locator('summary').tap();
  check(await run(()=>{
    const box=$$('.activity .tool-b').at(-1);
    return !!$('.tool-more[open]',box) && box.scrollWidth<=box.clientWidth+1;
  }),'展开全部来源后仍能在窄屏内阅读');
  await more.locator('summary').tap();
  await group.locator('.tool-h').first().tap();
  check(await run(()=>{
    const row=$('.activity',$$('.step-group').at(-1));
    return $('.tool-command',row).textContent==="python3 -c 'if True:\n    print(42)'" &&
      $('.tool-out',row).textContent==='42\n' && $$('.tool-copy',row).length===2;
  }),'命令保留缩进与换行，命令和输出可分别复制');
  check(await run(()=>{
    const t=newTool();
    const command='export PATH="/opt/local/bin:$PATH"\nnode tools/test-ui.js';
    mergeAcpTool(t,{kind:'execute',rawInput:{command}});
    return t.summary==='node tools/test-ui.js' && t.cmd===command &&
      commandSummary('export PATH=/bin:$PATH && git status')==='git status' &&
      commandSummary('export PATH=/usr/bin')==='export PATH=/usr/bin' &&
      commandSummary('export PATH=$(pwd); run').startsWith('export');
  }),'重复的 PATH 前缀只从单行摘要省略，保留独立命令和复杂脚本');
  await run(()=>Workbench.go('appearance'));
  for (const [size,px,height] of [['compact',13,32],['normal',16,36],['large',18,42],['xl',20,46],['small',14,32]]) {
    await page.selectOption('#pref-size',size);
    check(await page.evaluate(([px,height])=>{
      const row=$$('.activity').at(-1);
      return getComputedStyle($('.sample p')).fontSize===px+'px' && getComputedStyle($('.commentary')).fontSize===px+'px' &&
        $('.tool-h',row).offsetHeight===height && $('.sample-tool').offsetHeight===height &&
        $('#workBody').scrollWidth <= $('#workBody').clientWidth+1;
    },[px,height]),px+'px 消息字号预览与会话、工具行同步');
  }
  await page.tap('#workClose');
};
