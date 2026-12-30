/* 与本机 _sph_build_catalog.py 完全一致的目录分类规则（用于改标题后即时重归类） */
window.SPH_RULES = [
  ["国际贸易与337", "337|ITC|排除令|进口禁令|强迫劳动|关税|美国制造|普遍排除令|Tariff|国内产业|Naked Exports"],
  ["商标与品牌", "商标|品牌|混淆|通用化|Genericide|Trademark|祖产|戏仿|淡化|Havana"],
  ["版权与内容", "版权|著作权|歌词|音乐|冰上选曲|流媒体|Copyright|新闻事实|隐喻|公有领域|TouchMusic|沙马兰"],
  ["商业秘密与竞业", "商业秘密|窃密|竞业|秘密销售|保密|Trade Secret|估值模型|同一份秘密"],
  ["专利无效与复审", "IPR|PTAB|复审|无效|再审|双方复审|撤销|立案裁量|序前意见窗|重复专利|专利丛林|反骚扰"],
  ["专利授权与再颁", "再颁|251|书面描述|发明人|显而易见|专利族|申请|说明书|授权|权利要求|姐妹专利|审查指南|面谈配额|USPTO|检索账号|优先权|PriorityTypo|中小微"],
  ["许可与交易", "许可|转让|收费|FRAND|和解|定价|OTL|Licensing|一揽子|卖专利|合同|并购|提价|证券|版税"],
  ["软件与AI适格性", "适格|101|Alice|抽象|算法|\\bAI\\b|矩阵|软件|计算机|缓存|转码|搜索|节点展示|架构标签|服务器标准|界面图标|\\bAPI\\b|平台履约|驾驶数据"],
  ["药物与生命科学", "血氧|球囊|疫苗|生物|蓝色素|植物|化学品|仿制|药|Generic Drug|FDA|剂量|医疗"],
  ["诉讼程序与赔偿", "陪审团|裁决|赔偿|判赔|赔钱|索赔|判决|律师|上诉|管辖|调卷|禁令|侵权|证据|开示|诉讼|既判力|最高法院|SCOTUS|证人|仲裁|审判|时效|合宪|宪法|诉权|制裁|回避|承保|责任|反垄断|特权|行政法官|撤回|终止|确认之诉|A表|Schedule A|Proof|Litigation|Jurisdiction|Pretrial|冲突"],
  ["专利技术与侵权争议", "专利|芯片|滤芯|座椅|天线|卡号|恒温器|灯具|搅拌机|游戏主机|结构|产品|技术|Patent|Apple|Samsung|Dyson|NEC|Anker|CareDx|VLSI"],
];
window.SPH_CLASSIFY = function (title, tagsOut) {
  for (var i = 0; i < window.SPH_RULES.length; i++) {
    var re = new RegExp(window.SPH_RULES[i][1], "i");
    var m = String(title).match(re);
    if (m) { var hits = String(title).match(new RegExp(window.SPH_RULES[i][1], "gi")) || [];
      for (var j = 0; j < Math.min(3, hits.length); j++) tagsOut.push(hits[j]);
      return window.SPH_RULES[i][0]; }
  }
  return "综合法律与案例";
};
