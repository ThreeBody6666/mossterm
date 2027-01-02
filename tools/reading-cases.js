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
  check(await run(()=>$('#jump').classList.contains('unread') && $('#feed').scrollTop===90),
    '上翻后出现新内容提示，不强制滚动');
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
};
