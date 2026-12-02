const feature=/(?:优先级(?:别)?|優先級(?:別)?|优先程度|任务紧急程度|\b(?:priority|priorities)\b)/iu;
const removal=/(?:不需要|无需|毋须|不想要|不要|不用|先别|别|不显示|不添加|取消|移除|去掉|去除|删掉|删除|关闭|隐藏|\b(?:disable|hide|remove|without|no|turn off))\s*(?:(?:给|为)?(?:每个|每条|单个|the|a|task|item|任务|待办)|设置|显示|添加|加上?|新增|提供|字段|功能|的|\s)*$/iu;
const preserveBefore=/(?:不要|别|不用|不必|无需)\s*(?:再)?(?:改动?|修改|调整|更改)\s*(?:任务的?|原有的?|已有的?|这个)?$/u;
const preserveAfter=/^\s*(?:(?:字段|功能|设置|这一项)\s*)?(?:保持(?:原样|不变|现状)|先?不(?:用动|变|要改|用改|必改)|照旧)/u;

// An explicit request only applies to this turn. Preserving the current
// setting leaves priority unspecified so existing project data decides.
export function readPriorityRequest(text){
  if(typeof text!=='string')return undefined;
  const match=feature.exec(text);
  if(!match)return undefined;
  const before=text.slice(0,match.index), after=text.slice(match.index+match[0].length);
  if(preserveBefore.test(before) || preserveAfter.test(after))return undefined;
  const keepBefore=/(?:不要|别|不应|不必|不想)\s*(?:再)?(?:移除|取消|删除|隐藏|去掉|关闭)\s*(?:任务的?|这个)?$|\b(?:do not|don't|don’t|never)\s+(?:remove|disable|hide)\s+(?:(?:task|the)\s+)*$/iu;
  const keepAfter=/^\s*(?:字段|功能)?\s*(?:不要|别|不用)\s*(?:再)?(?:移除|删除|隐藏|去掉|关闭|取消)/u;
  if(keepBefore.test(before) || keepAfter.test(after))return true;
  const pendingRemoval=/^\s*(?:还是|仍然|依然)?(?:还)?(?:没有|没|未)(?:被)?(?:移除|去掉|隐藏|删掉|关闭|取消)/u;
  if(pendingRemoval.test(after))return false;
  if(removal.test(before) || /^\s*(?:字段|功能|这一项)?\s*(?:给)?(?:不需要了?|不用了|先?不要了?|取消(?:掉)?|移除|去除|去掉|删除|删掉|关闭|隐藏(?:起来)?)/u.test(after))return false;
  return true;
}

// Inherit only for a non-specific correction, never past an intervening
// substantive request. This also works with existing V5 chat histories.
export function isRetryFeedback(text){
  if(typeof text!=='string')return false;
  const phrase=text.toLowerCase().replace(/[\s，,。.!！?？、；;：:]/gu,'');
  if(/^(?:please)?(?:retry|tryagain|fix(?:it|this)?|stillmissing|stillnotthere|notimplemented|youdidn.taddit)+$/u.test(phrase))return true;
  if(/^(?:怎么)?(?:还是一样|仍然一样|和(?:上次|之前)一样)$/u.test(phrase))return true;
  if(!/(?:没|未|修|重试|再试|不对|不行|不工作|不见|看不(?:到|出)|有问题|失败)/u.test(phrase))return false;
  const rest=phrase.replace(/为什么|怎么|刚才|上一次|上一轮|上次|上轮|之前|这次|这个|这项|那个|要求|需求|功能|反馈|所说的|提到的|不是|没有|还是|仍然|依然|完全|根本|帮我|麻烦|请你|一下|一次|重新|修复|修正|修好|修一下|修|重试|再试|做到|实现|生效|体现|看到|看见|看出来|看不到|看不见|看不出来|不见|显示|出现|加上|添加|解决|不工作|不对|不行|有问题|失败|增加|加|任何|变化|成功|继续|再|仍|还|又|没|未|你|我|它|请|了|好|的|啊|呀|呢|吧|哦|到|做|按/gu,'');
  return rest.length===0;
}

export function priorityForTurn(text,history=[]){
  const direct=readPriorityRequest(text);
  if(direct!==undefined || !isRetryFeedback(text))return direct;
  for(let i=history.length-1;i>=0;i--){
    const message=history[i];
    if(message?.role!=='user' || typeof message.text!=='string' || !message.text.trim() || isRetryFeedback(message.text))continue;
    return readPriorityRequest(message.text);
  }
  return undefined;
}
