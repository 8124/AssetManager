/**
 * 旅行领域模型：把一张旅行 Excel 解析成可展示的行程对象。
 *
 * 设计原则：容忍手写表格的不规范 —— 列顺序随意、缺少日期、金额写成 "198+17"、
 * 只写目的地不写国家。地图上按「国家」整体高亮，所以完全不需要经纬度；
 * 国家能自动从目的地城市推出来（内置城市 → 国家字典）。
 */

import { evalSimpleExpression } from '@/domain/asset';
import type { IXlsxSheet } from '@/lib/xlsx';

/* ============ 类型 ============ */

export interface ITripExpense {
  /** 日期 YYYY-MM-DD（可能为空） */
  date: string;
  /** 分类：住宿 / 交通 / 餐饮 … */
  category: string;
  /** 事项 */
  item: string;
  /** 金额（人民币） */
  amount: number;
  note: string;
}

export interface ITripSchedule {
  date: string;
  title: string;
}

export interface ITrip {
  /** 稳定 id（文件名） */
  id: string;
  fileName: string;
  /** 展示名：目的地 */
  title: string;
  /** 国家/地区（中文，用于地图高亮；可能为空） */
  country: string;
  /** 旅行简述（一句话概括，可能为空） */
  summary: string;
  startDate: string;
  endDate: string;
  /** 行程天数（有起止日期时按日历差算，否则用日程里出现的天数） */
  days: number | null;
  schedule: ITripSchedule[];
  expenses: ITripExpense[];
  /** 总花费（人民币） */
  totalCost: number;
  /** 按分类汇总的花费（金额降序） */
  costByCategory: { name: string; value: number }[];
}

/* ============ 城市 → 国家（写字楼级的够用，不需要坐标） ============ */

/** 每行：[城市名（多个用 | 分隔）, 国家] */
const CITY_COUNTRY_TABLE: [string, string][] = [
['东京|Tokyo|东京都', '日本'],
  ['大阪|Osaka', '日本'],
  ['京都|Kyoto', '日本'],
  ['札幌|北海道|Sapporo|Hokkaido', '日本'],
  ['冲绳|那霸|Okinawa|Naha', '日本'],
  ['名古屋|Nagoya', '日本'],
  ['福冈|Fukuoka', '日本'],
  ['奈良|Nara', '日本'],
  ['箱根|Hakone', '日本'],
  ['富士山|河口湖|Mount Fuji', '日本'],
  ['镰仓|Kamakura', '日本'],
  ['神户|Kobe', '日本'],
  ['首尔|汉城|Seoul', '韩国'],
  ['釜山|Busan', '韩国'],
  ['济州岛|济州|Jeju', '韩国'],
  ['曼谷|Bangkok', '泰国'],
  ['清迈|Chiang Mai', '泰国'],
  ['普吉岛|普吉|Phuket', '泰国'],
  ['新加坡|Singapore', '新加坡'],
  ['吉隆坡|Kuala Lumpur', '马来西亚'],
  ['沙巴|亚庇|Kota Kinabalu', '马来西亚'],
  ['巴厘岛|登巴萨|Bali', '印度尼西亚'],
  ['雅加达|Jakarta', '印度尼西亚'],
  ['河内|Hanoi', '越南'],
  ['胡志明市|西贡|Ho Chi Minh', '越南'],
  ['岘港|Da Nang', '越南'],
  ['芽庄|Nha Trang', '越南'],
  ['马尼拉|Manila', '菲律宾'],
  ['长滩岛|Boracay', '菲律宾'],
  ['金边|Phnom Penh', '柬埔寨'],
  ['暹粒|吴哥|Siem Reap', '柬埔寨'],
  ['仰光|Yangon', '缅甸'],
  ['加德满都|Kathmandu', '尼泊尔'],
  ['新德里|德里|Delhi', '印度'],
  ['孟买|Mumbai', '印度'],
  ['科伦坡|Colombo', '斯里兰卡'],
  ['马累|马尔代夫|Maldives', '马尔代夫'],
  ['迪拜|Dubai', '阿联酋'],
  ['阿布扎比|Abu Dhabi', '阿联酋'],
  ['多哈|Doha', '卡塔尔'],
  ['伊斯坦布尔|Istanbul', '土耳其'],
  ['卡帕多奇亚|Cappadocia', '土耳其'],
  ['特拉维夫|Tel Aviv', '以色列'],
  ['乌兰巴托|Ulaanbaatar', '蒙古'],
  ['阿拉木图|Almaty', '哈萨克斯坦'],
  ['塔什干|Tashkent', '乌兹别克斯坦'],
  ['香港|Hong Kong', '中国香港'],
  ['澳门|Macau|Macao', '中国澳门'],
  ['台北|Taipei', '中国台湾'],
  ['高雄|Kaohsiung', '中国台湾'],
  ['台中|Taichung', '中国台湾'],
  ['台南|Tainan', '中国台湾'],
  ['垦丁|Kenting', '中国台湾'],
  ['花莲|Hualien', '中国台湾'],
  ['北京|Beijing', '中国'],
  ['上海|Shanghai', '中国'],
  ['广州|Guangzhou', '中国'],
  ['深圳|Shenzhen', '中国'],
  ['成都|Chengdu', '中国'],
  ['重庆|Chongqing', '中国'],
  ['杭州|Hangzhou', '中国'],
  ['南京|Nanjing', '中国'],
  ['苏州|Suzhou', '中国'],
  ['西安|XiAn|Xian', '中国'],
  ['武汉|Wuhan', '中国'],
  ['长沙|Changsha', '中国'],
  ['厦门|Xiamen', '中国'],
  ['青岛|Qingdao', '中国'],
  ['大连|Dalian', '中国'],
  ['天津|Tianjin', '中国'],
  ['昆明|Kunming', '中国'],
  ['大理|Dali', '中国'],
  ['丽江|Lijiang', '中国'],
  ['香格里拉|Shangri-La', '中国'],
  ['西双版纳|景洪|Xishuangbanna', '中国'],
  ['三亚|Sanya', '中国'],
  ['海口|Haikou', '中国'],
  ['桂林|Guilin', '中国'],
  ['阳朔|Yangshuo', '中国'],
  ['北海|Beihai', '中国'],
  ['张家界|Zhangjiajie', '中国'],
  ['黄山|Huangshan', '中国'],
  ['拉萨|Lhasa', '中国'],
  ['乌鲁木齐|Urumqi', '中国'],
  ['喀什|Kashgar', '中国'],
  ['敦煌|Dunhuang', '中国'],
  ['哈尔滨|Harbin', '中国'],
  ['漠河|Mohe', '中国'],
  ['长白山|Changbaishan', '中国'],
  ['沈阳|Shenyang', '中国'],
  ['长春|Changchun', '中国'],
  ['呼和浩特|Hohhot', '中国'],
  ['呼伦贝尔|Hulunbuir', '中国'],
  ['银川|Yinchuan', '中国'],
  ['西宁|Xining', '中国'],
  ['兰州|Lanzhou', '中国'],
  ['郑州|Zhengzhou', '中国'],
  ['洛阳|Luoyang', '中国'],
  ['开封|Kaifeng', '中国'],
  ['平遥|Pingyao', '中国'],
  ['济南|Jinan', '中国'],
  ['合肥|Hefei', '中国'],
  ['福州|Fuzhou', '中国'],
  ['泉州|Quanzhou', '中国'],
  ['南昌|Nanchang', '中国'],
  ['婺源|Wuyuan', '中国'],
  ['贵阳|Guiyang', '中国'],
  ['南宁|Nanning', '中国'],
  ['太原|Taiyuan', '中国'],
  ['石家庄|Shijiazhuang', '中国'],
  ['宁波|Ningbo', '中国'],
  ['无锡|Wuxi', '中国'],
  ['绍兴|Shaoxing', '中国'],
  ['扬州|Yangzhou', '中国'],
  ['九寨沟|Jiuzhaigou', '中国'],
  ['稻城|亚丁|Daocheng', '中国'],
  ['潮州|Chaozhou', '中国'],
  ['伦敦|London', '英国'],
  ['爱丁堡|Edinburgh', '英国'],
  ['巴黎|Paris', '法国'],
  ['尼斯|Nice', '法国'],
  ['里昂|Lyon', '法国'],
  ['马赛|Marseille', '法国'],
  ['罗马|Rome|Roma', '意大利'],
  ['米兰|Milan|Milano', '意大利'],
  ['威尼斯|Venice|Venezia', '意大利'],
  ['佛罗伦萨|Florence|Firenze', '意大利'],
  ['那不勒斯|Naples', '意大利'],
  ['巴塞罗那|Barcelona', '西班牙'],
  ['马德里|Madrid', '西班牙'],
  ['塞维利亚|Seville', '西班牙'],
  ['里斯本|Lisbon', '葡萄牙'],
  ['波尔图|Porto', '葡萄牙'],
  ['阿姆斯特丹|Amsterdam', '荷兰'],
  ['鹿特丹|Rotterdam', '荷兰'],
  ['布鲁塞尔|Brussels', '比利时'],
  ['柏林|Berlin', '德国'],
  ['慕尼黑|Munich', '德国'],
  ['法兰克福|Frankfurt', '德国'],
  ['科隆|Cologne', '德国'],
  ['苏黎世|Zurich', '瑞士'],
  ['因特拉肯|Interlaken', '瑞士'],
  ['卢塞恩|Lucerne', '瑞士'],
  ['日内瓦|Geneva', '瑞士'],
  ['维也纳|Vienna', '奥地利'],
  ['萨尔茨堡|Salzburg', '奥地利'],
  ['布拉格|Prague', '捷克'],
  ['布达佩斯|Budapest', '匈牙利'],
  ['克拉科夫|Krakow', '波兰'],
  ['华沙|Warsaw', '波兰'],
  ['哥本哈根|Copenhagen', '丹麦'],
  ['斯德哥尔摩|Stockholm', '瑞典'],
  ['奥斯陆|Oslo', '挪威'],
  ['赫尔辛基|Helsinki', '芬兰'],
  ['雷克雅未克|Reykjavik', '冰岛'],
  ['都柏林|Dublin', '爱尔兰'],
  ['雅典|Athens', '希腊'],
  ['圣托里尼|Santorini', '希腊'],
  ['莫斯科|Moscow', '俄罗斯'],
  ['圣彼得堡|Saint Petersburg', '俄罗斯'],
  ['贝尔格莱德|Belgrade', '塞尔维亚'],
  ['杜布罗夫尼克|Dubrovnik', '克罗地亚'],
  ['布莱德|Bled', '斯洛文尼亚'],
  ['纽约|New York', '美国'],
  ['洛杉矶|Los Angeles', '美国'],
  ['旧金山|San Francisco', '美国'],
  ['西雅图|Seattle', '美国'],
  ['芝加哥|Chicago', '美国'],
  ['波士顿|Boston', '美国'],
  ['华盛顿|Washington', '美国'],
  ['拉斯维加斯|Las Vegas', '美国'],
  ['檀香山|夏威夷|Honolulu|Hawaii', '美国'],
  ['迈阿密|Miami', '美国'],
  ['奥兰多|Orlando', '美国'],
  ['温哥华|Vancouver', '加拿大'],
  ['多伦多|Toronto', '加拿大'],
  ['蒙特利尔|Montreal', '加拿大'],
  ['墨西哥城|Mexico City', '墨西哥'],
  ['坎昆|Cancun', '墨西哥'],
  ['圣保罗|Sao Paulo', '巴西'],
  ['里约热内卢|Rio de Janeiro', '巴西'],
  ['布宜诺斯艾利斯|Buenos Aires', '阿根廷'],
  ['利马|Lima', '秘鲁'],
  ['库斯科|Cusco', '秘鲁'],
  ['悉尼|Sydney', '澳大利亚'],
  ['墨尔本|Melbourne', '澳大利亚'],
  ['布里斯班|Brisbane', '澳大利亚'],
  ['黄金海岸|Gold Coast', '澳大利亚'],
  ['凯恩斯|Cairns', '澳大利亚'],
  ['奥克兰|Auckland', '新西兰'],
  ['皇后镇|Queenstown', '新西兰'],
  ['开普敦|Cape Town', '南非'],
  ['开罗|Cairo', '埃及'],
  ['内罗毕|Nairobi', '肯尼亚'],
  ['马拉喀什|Marrakesh', '摩洛哥'],
  ['卡萨布兰卡|Casablanca', '摩洛哥'],
  ['毛里求斯|Mauritius', '毛里求斯'],
];

/* ============ 国家名归一化 ============ */

/** 常见别名 → 规范中文名 */
const COUNTRY_ALIAS: Record<string, string> = {
  香港: '中国香港',
  澳门: '中国澳门',
  台湾: '中国台湾',
  中国大陆: '中国',
  内地: '中国',
  阿联酋长国: '阿联酋',
};

/** 英文（及少数常用写法）→ 规范中文名 */
const COUNTRY_EN: Record<string, string> = {
  japan: '日本',
  korea: '韩国',
  'south korea': '韩国',
  'north korea': '朝鲜',
  china: '中国',
  'hong kong': '中国香港',
  macau: '中国澳门',
  macao: '中国澳门',
  taiwan: '中国台湾',
  thailand: '泰国',
  singapore: '新加坡',
  malaysia: '马来西亚',
  indonesia: '印度尼西亚',
  vietnam: '越南',
  philippines: '菲律宾',
  cambodia: '柬埔寨',
  myanmar: '缅甸',
  laos: '老挝',
  'lao pdr': '老挝',
  nepal: '尼泊尔',
  india: '印度',
  'sri lanka': '斯里兰卡',
  maldives: '马尔代夫',
  mongolia: '蒙古',
  kazakhstan: '哈萨克斯坦',
  uzbekistan: '乌兹别克斯坦',
  'united arab emirates': '阿联酋',
  uae: '阿联酋',
  qatar: '卡塔尔',
  turkey: '土耳其',
  israel: '以色列',
  'saudi arabia': '沙特阿拉伯',
  'united kingdom': '英国',
  uk: '英国',
  'great britain': '英国',
  france: '法国',
  germany: '德国',
  italy: '意大利',
  spain: '西班牙',
  portugal: '葡萄牙',
  netherlands: '荷兰',
  belgium: '比利时',
  switzerland: '瑞士',
  austria: '奥地利',
  czech: '捷克',
  'czech rep.': '捷克',
  hungary: '匈牙利',
  poland: '波兰',
  greece: '希腊',
  denmark: '丹麦',
  sweden: '瑞典',
  norway: '挪威',
  finland: '芬兰',
  iceland: '冰岛',
  ireland: '爱尔兰',
  russia: '俄罗斯',
  croatia: '克罗地亚',
  serbia: '塞尔维亚',
  slovenia: '斯洛文尼亚',
  romania: '罗马尼亚',
  ukraine: '乌克兰',
  'united states': '美国',
  usa: '美国',
  'united states of america': '美国',
  canada: '加拿大',
  mexico: '墨西哥',
  brazil: '巴西',
  argentina: '阿根廷',
  chile: '智利',
  peru: '秘鲁',
  cuba: '古巴',
  australia: '澳大利亚',
  'new zealand': '新西兰',
  fiji: '斐济',
  'south africa': '南非',
  egypt: '埃及',
  kenya: '肯尼亚',
  morocco: '摩洛哥',
  mauritius: '毛里求斯',
  seychelles: '塞舌尔',
  madagascar: '马达加斯加',
};

/** 已知国家名集合：城市字典 + 英文表 + 别名表里的目标值 */
const KNOWN_COUNTRIES = new Set<string>([
  ...CITY_COUNTRY_TABLE.map(([, country]) => country),
  ...Object.values(COUNTRY_EN),
  ...Object.values(COUNTRY_ALIAS),
]);

/* ============ 通用文本工具 ============ */

function clean(value: string | undefined): string {
  return (value ?? '').replace(/\u00a0/g, ' ').trim();
}

/** 去掉行政区后缀，让「东京都」「大阪市」也能命中 */
function normalizePlaceName(raw: string): string {
  return raw
    .replace(/[（(].*?[)）]/g, '')
    .replace(/\s+/g, '')
    .replace(/(特别行政区|自治区|省|市|县|都|府)$/u, '')
    .trim()
    .toLowerCase();
}

/** 城市名（含别名）→ 国家，长名字优先，避免短串误命中 */
const CITY_INDEX: { name: string; country: string }[] = CITY_COUNTRY_TABLE.flatMap(([names, country]) =>
  names
    .split('|')
    .map((name) => ({ name: normalizePlaceName(name), country }))
    .filter((item) => item.name),
).sort((a, b) => b.name.length - a.name.length);

/** 国家名归一化：别名 / 英文 / 去后缀 / 包含匹配，认不出来就原样返回 */
function normalizeCountry(raw: string): string {
  const text = clean(raw).replace(/\s+/g, ' ');
  if (!text) return '';

  if (COUNTRY_ALIAS[text]) return COUNTRY_ALIAS[text];
  if (KNOWN_COUNTRIES.has(text)) return text;

  const en = COUNTRY_EN[text.toLowerCase()];
  if (en) return en;

  // 「日本国」「大韩民国」这类多写一个字的情况
  const stripped = text.replace(/(共和国|合众国|联邦|王国|国)$/u, '');
  if (stripped && KNOWN_COUNTRIES.has(stripped)) return stripped;

  // 「日本东京」「泰国曼谷」：包含已知国家名
  for (const name of KNOWN_COUNTRIES) {
    if (name.length >= 2 && text.includes(name)) return name;
  }
  return text;
}

/** 目的地城市 → 国家（认不出来返回空串） */
function countryFromPlace(raw: string): string {
  const text = normalizePlaceName(raw);
  if (!text) return '';
  for (const item of CITY_INDEX) {
    if (item.name === text) return item.country;
  }
  for (const item of CITY_INDEX) {
    if (item.name.length >= 2 && text.includes(item.name)) return item.country;
  }
  return '';
}

/** 归一化日期：支持 2026-04-01 / 2026/4/1 / 2026年4月1日 / Excel 序列号 */
function normalizeDate(raw: string): string {
  const text = clean(raw);
  if (!text) return '';

  if (/^\d{5}(\.\d+)?$/.test(text)) {
    const serial = Number(text);
    if (serial > 20000 && serial < 80000) {
      const d = new Date(Math.round((Math.floor(serial) - 25569) * 86400000));
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
    }
  }

  // 已经带时间（2026-04-01 13:00）时只取日期部分
  const textOnly = text.split(/[ T]/)[0];
  const m = /^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/.exec(textOnly);
  if (m) {
    const pad = (n: number) => String(n).padStart(2, '0');
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${m[1]}-${pad(month)}-${pad(day)}`;
    }
  }

  // 只有月日（4/1）：补当前年份没有意义，直接丢弃，避免统计出错
  return '';
}

/** 金额：支持 1,234.5 / ¥120 / 198+17 / 1.2万 */
function parseAmount(raw: string): number {
  const text = clean(raw).replace(/[¥￥$元人民币,，\s]/g, '');
  if (!text) return NaN;

  const wan = /^([\d.]+)万$/.exec(text);
  if (wan) return +(Number(wan[1]) * 10000).toFixed(2);

  if (/^-?\d+(\.\d+)?$/.test(text)) return Number(text);

  const value = evalSimpleExpression(text);
  return Number.isNaN(value) ? NaN : value;
}

function isSummaryRow(row: string[]): boolean {
  return row.some((cell) => /^(总计|合计|小计|总额|总和|total)/i.test(clean(cell)));
}

/**
 * 没填分类（或老格式没有分类列）时，按事项名猜一个分类，
 * 这样费用结构在详情里才不会全挤在「其他」。
 */
const CATEGORY_HINTS: { category: string; keywords: RegExp }[] = [
  { category: '签证', keywords: /签证|通行证|签注/i },
  { category: '住宿', keywords: /住宿|酒店|民宿|旅馆|客栈|房费|晚$/i },
  { category: '交通', keywords: /机票|航班|高铁|火车|动车|地铁|巴士|公交|打车|租车|加油|交通|suica|sucia|icoca|jr|pass/i },
  { category: '餐饮', keywords: /吃|餐|饭|料理|咖啡|奶茶|甜品|酒|拉面|寿司|烧烤/i },
  { category: '门票', keywords: /门票|景点|一日游|乐园|温泉|博物馆|寺|神社|演出|展览/i },
  { category: '购物', keywords: /购物|药妆|手信|礼物|纪念品|免税|衣服|鞋|包|个人用品|日用|洗漱/i },
  { category: '现金', keywords: /现金|兑换|取现/i },
];

function inferCategory(item: string): string {
  for (const hint of CATEGORY_HINTS) {
    if (hint.keywords.test(item)) return hint.category;
  }
  return '其他';
}

/* ============ 表头识别 ============ */

type Field = 'date' | 'title' | 'category' | 'item' | 'amount' | 'note';

const HEADER_KEYWORDS: Record<Field, string[]> = {
  date: ['日期', '出发日期', '时间日', 'date', 'day'],
  title: ['行程', '活动', '安排', '景点', '游玩', '地点', 'schedule', 'activity'],
  category: ['分类', '类别', '类型', 'category', 'type'],
  item: ['事项', '项目', '名称', '费用项', '明细', 'item'],
  amount: ['费用', '金额', '花费', '支出', '价格', 'amount', 'cost', 'price'],
  note: ['备注', '说明', 'note', 'remark', 'memo'],
};

function matchField(header: string, extra: Field[]): Field | null {
  const text = clean(header).toLowerCase();
  if (!text) return null;
  for (const field of extra) {
    for (const keyword of HEADER_KEYWORDS[field]) {
      if (text === keyword.toLowerCase()) return field;
    }
  }
  for (const field of extra) {
    for (const keyword of HEADER_KEYWORDS[field]) {
      if (text.includes(keyword.toLowerCase())) return field;
    }
  }
  return null;
}

function findHeaderRow(rows: string[][]): number {
  for (let i = 0; i < Math.min(rows.length, 8); i++) {
    const filled = rows[i].filter((cell) => clean(cell) !== '');
    if (filled.length >= 2) return i;
  }
  return -1;
}

function mapHeader(row: string[], fields: Field[]): Partial<Record<Field, number>> {
  const mapping: Partial<Record<Field, number>> = {};
  row.forEach((cell, index) => {
    const field = matchField(cell, fields);
    if (field && mapping[field] === undefined) mapping[field] = index;
  });
  return mapping;
}

/* ============ 单张 sheet 的解析 ============ */

interface IInfoFields {
  destination: string;
  country: string;
  start: string;
  end: string;
  summary: string;
}

const INFO_KEYS: Record<keyof IInfoFields, string[]> = {
  destination: ['目的地', '城市', '地点', '旅行地', '国家城市', 'destination', 'city'],
  country: ['国家', '国家地区', '国家/地区', '地区', 'country'],
  start: ['出发日期', '开始日期', '出发', 'start', 'startdate'],
  end: ['返回日期', '结束日期', '返程', 'end', 'enddate'],
  summary: ['旅行简述', '简述', '简介', '描述', '旅行描述', '一句话', 'summary', 'brief'],
};

function matchInfoKey(text: string): keyof IInfoFields | null {
  const key = clean(text).toLowerCase().replace(/[\s/、:：]/g, '');
  if (!key || key === '项目' || key === '字段' || key === '项') return null;
  for (const [field, keywords] of Object.entries(INFO_KEYS) as [keyof IInfoFields, string[]][]) {
    for (const keyword of keywords) {
      if (key === keyword.toLowerCase()) return field;
    }
  }
  return null;
}

/** 解析「项目 | 内容」形式的行程信息表（支持横排：首行是键、次行是值） */
function parseInfoSheet(rows: string[][]): Partial<IInfoFields> {
  const result: Partial<IInfoFields> = {};

  // 横排布局：首行出现 2 个以上已知键
  const headerRow = rows.find((row) => row.filter((cell) => matchInfoKey(cell)).length >= 2);
  if (headerRow) {
    const keys = headerRow.map((cell) => matchInfoKey(cell));
    const valueRow = rows[rows.indexOf(headerRow) + 1];
    if (valueRow) {
      keys.forEach((key, index) => {
        if (key && !result[key]) result[key] = clean(valueRow[index]);
      });
    }
    if (Object.keys(result).length >= 2) return result;
  }

  // 竖排布局：每行 key → value
  for (const row of rows) {
    const key = matchInfoKey(row[0]);
    if (!key) continue;
    const value = clean(row.slice(1).find((cell) => clean(cell) !== ''));
    if (value && !result[key]) result[key] = value;
  }
  return result;
}

function parseExpenseRows(rows: string[][], mapping: Partial<Record<Field, number>>, startIndex: number): ITripExpense[] {
  const list: ITripExpense[] = [];
  const get = (row: string[], field: Field) => {
    const index = mapping[field];
    return index == null ? '' : clean(row[index]);
  };

  for (let i = startIndex; i < rows.length; i++) {
    const row = rows[i];
    if (row.every((cell) => clean(cell) === '')) continue;
    if (isSummaryRow(row)) continue;

    const amount = parseAmount(get(row, 'amount'));
    const item = get(row, 'item') || get(row, 'title');
    if (Number.isNaN(amount) || !item) continue;

    list.push({
      date: normalizeDate(get(row, 'date')),
      category: get(row, 'category') || inferCategory(item),
      item,
      amount: +amount.toFixed(2),
      note: get(row, 'note'),
    });
  }
  return list;
}

function parseScheduleRows(
  rows: string[][],
  mapping: Partial<Record<Field, number>>,
  startIndex: number,
): ITripSchedule[] {
  const list: ITripSchedule[] = [];
  const get = (row: string[], field: Field) => {
    const index = mapping[field];
    return index == null ? '' : clean(row[index]);
  };

  for (let i = startIndex; i < rows.length; i++) {
    const row = rows[i];
    if (row.every((cell) => clean(cell) === '')) continue;

    const title = get(row, 'title') || get(row, 'item');
    if (!title) continue;

    list.push({ date: normalizeDate(get(row, 'date')), title });
  }
  return list;
}

/* ============ 主入口 ============ */

/**
 * 文件名里的出发日期。
 *
 * 约定命名是「目的地 + 出发日期」，如 `东京20260512.xlsx`、`普吉岛_2026-05-12.xlsx`。
 * 认第一处能成立的 年月日（月 1~12 / 日 1~31），认不出来返回空串。
 */
function dateFromFileName(fileName: string): string {
  const base = fileName.replace(/\.(xlsx|xlsm)$/i, '');
  const re = /(20\d{2})[-_.年]?(\d{1,2})[-_.月]?(\d{1,2})/g;
  for (const match of base.matchAll(re)) {
    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${year}-${pad(month)}-${pad(day)}`;
    }
  }
  return '';
}

/** 文件名去掉扩展名、日期和个人前缀，作为默认目的地 */
function titleFromFileName(fileName: string): string {
  const base = fileName.replace(/\.(xlsx|xlsm)$/i, '');
  // 「目的地+日期」命名：先剥掉日期，剩下的才是地名
  const withoutDate = base.replace(/[-_\s.]*20\d{2}[-_.年]?\d{1,2}[-_.月]?\d{1,2}日?/g, '');
  const cleaned = (withoutDate || base)
    .replace(/^[\d\s._~·-]+/, '')
    .replace(/(旅行|行程|记录|账单|花费|攻略)$/g, '')
    .replace(/[-_—~·\s]+$/, '')
    .trim();
  return cleaned || base.trim();
}

function dayDiff(start: string, end: string): number | null {
  if (!start || !end) return null;
  const a = Date.parse(`${start}T00:00:00Z`);
  const b = Date.parse(`${end}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b) || b < a) return null;
  return Math.round((b - a) / 86400000) + 1;
}

/**
 * 把一个 xlsx 解析成行程。
 * 规则：先按 sheet 名判断用途（行程信息 / 日程 / 费用），
 * 名字识别不出来时按表头字段猜，保证老格式（事项|费用|备注）也能读。
 */
export function parseTrip(fileName: string, sheets: IXlsxSheet[]): ITrip {
  let info: Partial<IInfoFields> = {};
  const expenses: ITripExpense[] = [];
  const schedule: ITripSchedule[] = [];
  const unusedSheets: IXlsxSheet[] = [];

  for (const sheet of sheets) {
    const name = sheet.name;
    const headerIndex = findHeaderRow(sheet.rows);
    if (headerIndex < 0) continue;

    const isInfoByName = /信息|简介|概览|info/i.test(name);
    const isScheduleByName = /日程|行程安排|安排|schedule|itinerary/i.test(name);
    const isExpenseByName = /费用|花费|开销|账单|支出|expense|cost/i.test(name);

    if (isInfoByName && !isExpenseByName) {
      info = { ...parseInfoSheet(sheet.rows), ...info };
      continue;
    }

    if (isExpenseByName || isScheduleByName) {
      const fields: Field[] = isExpenseByName
        ? ['date', 'category', 'item', 'amount', 'note', 'title']
        : ['date', 'title', 'item'];
      const mapping = mapHeader(sheet.rows[headerIndex], fields);
      if (isExpenseByName && mapping.amount == null) {
        unusedSheets.push(sheet);
        continue;
      }
      if (isScheduleByName && mapping.title == null && mapping.item == null) {
        unusedSheets.push(sheet);
        continue;
      }
      if (isExpenseByName) {
        expenses.push(...parseExpenseRows(sheet.rows, mapping, headerIndex + 1));
      } else {
        schedule.push(...parseScheduleRows(sheet.rows, mapping, headerIndex + 1));
      }
      continue;
    }

    // 名字没提示：按表头猜
    const expenseMapping = mapHeader(sheet.rows[headerIndex], ['date', 'category', 'item', 'amount', 'note', 'title']);
    if (expenseMapping.amount != null) {
      expenses.push(...parseExpenseRows(sheet.rows, expenseMapping, headerIndex + 1));
      continue;
    }
    const scheduleMapping = mapHeader(sheet.rows[headerIndex], ['date', 'title', 'item']);
    if (scheduleMapping.title != null) {
      schedule.push(...parseScheduleRows(sheet.rows, scheduleMapping, headerIndex + 1));
      continue;
    }
    unusedSheets.push(sheet);
  }

  // 费用表没认出来时，退一步用「任意 sheet 里带金额列」兜底（老格式常见）
  if (expenses.length === 0) {
    for (const sheet of unusedSheets) {
      const headerIndex = findHeaderRow(sheet.rows);
      if (headerIndex < 0) continue;
      const mapping = mapHeader(sheet.rows[headerIndex], ['date', 'category', 'item', 'amount', 'note']);
      if (mapping.amount == null) continue;
      expenses.push(...parseExpenseRows(sheet.rows, mapping, headerIndex + 1));
    }
  }

  const fileNameTitle = titleFromFileName(fileName);
  const destination = clean(info.destination) || fileNameTitle;

  // 国家：Excel 里写了就归一化，没写就从目的地城市推
  const country = normalizeCountry(info.country) || countryFromPlace(destination) || normalizeCountry(destination);

  // 出发日期：Excel 里填了就用 Excel 的；没填就取文件名里的日期（目的地+日期命名）
  const startDate = normalizeDate(info.start ?? '') || dateFromFileName(fileName);
  const endDate = normalizeDate(info.end ?? '');

  const scheduleDates = Array.from(new Set(schedule.map((item) => item.date).filter(Boolean))).sort();
  const expenseDates = expenses.map((item) => item.date).filter(Boolean).sort();

  const finalStart = startDate || scheduleDates[0] || expenseDates[0] || '';
  const finalEnd = endDate || scheduleDates[scheduleDates.length - 1] || expenseDates[expenseDates.length - 1] || '';

  const totalCost = +expenses.reduce((sum, item) => sum + item.amount, 0).toFixed(2);

  const categoryMap = new Map<string, number>();
  for (const item of expenses) {
    categoryMap.set(item.category, +((categoryMap.get(item.category) ?? 0) + item.amount).toFixed(2));
  }
  const costByCategory = Array.from(categoryMap, ([name, value]) => ({ name, value })).sort(
    (a, b) => b.value - a.value,
  );

  const days = dayDiff(finalStart, finalEnd) ?? (scheduleDates.length || null);

  return {
    id: fileName,
    fileName,
    title: destination || fileNameTitle || fileName,
    country,
    summary: clean(info.summary),
    startDate: finalStart,
    endDate: finalEnd,
    days,
    schedule: [...schedule].sort((a, b) => (a.date || '9999').localeCompare(b.date || '9999')),
    expenses,
    totalCost,
    costByCategory,
  };
}

/** 汇总所有行程的统计指标 */
export function summarizeTrips(trips: ITrip[]) {
  const totalCost = +trips.reduce((sum, trip) => sum + trip.totalCost, 0).toFixed(2);
  const countries = new Set<string>();
  const places = new Set<string>();
  let lastTripDate = '';

  for (const trip of trips) {
    if (trip.country) countries.add(trip.country);
    places.add(`${trip.country}|${trip.title}`);
    const date = trip.endDate || trip.startDate;
    if (date > lastTripDate) lastTripDate = date;
  }

  return {
    tripCount: trips.length,
    countryCount: countries.size,
    placeCount: places.size,
    totalCost,
    lastTripDate,
  };
}

/** 按国家分组（地图上点国家时用），顺序保持传入顺序 */
export function groupTripsByCountry(trips: ITrip[]): Map<string, ITrip[]> {
  const map = new Map<string, ITrip[]>();
  for (const trip of trips) {
    if (!trip.country) continue;
    const list = map.get(trip.country) ?? [];
    list.push(trip);
    map.set(trip.country, list);
  }
  return map;
}

/** 两个 YYYY-MM-DD 之间相差的天数（to 晚于 from 时为正） */
export function daysBetween(from: string, to: string): number | null {
  if (!from || !to) return null;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return null;
  return Math.round((b - a) / 86400000);
}

/** 按年份分组，用于年份筛选 */
export function groupTripsByYear(trips: ITrip[]): { year: string; trips: ITrip[] }[] {
  const map = new Map<string, ITrip[]>();
  for (const trip of trips) {
    const year = trip.startDate.slice(0, 4) || '未知';
    const list = map.get(year) ?? [];
    list.push(trip);
    map.set(year, list);
  }
  return Array.from(map, ([year, list]) => ({
    year,
    trips: [...list].sort((a, b) => b.startDate.localeCompare(a.startDate)),
  })).sort((a, b) => b.year.localeCompare(a.year));
}
