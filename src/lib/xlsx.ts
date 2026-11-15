/**
 * 零依赖 xlsx 读取器。
 *
 * xlsx 本质是一个 zip 包：解压后读 `xl/sharedStrings.xml`（共享字符串）、
 * `xl/styles.xml`（判断哪些单元格是日期）、`xl/worksheets/sheetN.xml`（单元格）。
 * 这里用最小实现完成这三步，避免为读一张表引入 SheetJS 这类重依赖。
 *
 * 只支持 .xlsx / .xlsm（Office 2007+ 的 OOXML 格式），不支持老的二进制 .xls。
 */

export interface IXlsxSheet {
  /** sheet 名（和工作簿里的标签一致） */
  name: string;
  /** 行 × 列的二维文本矩阵；单元格已补齐为空字符串，日期已转成 YYYY-MM-DD[ HH:mm] */
  rows: string[][];
}

const decoder = new TextDecoder('utf-8');

/* ============ zip 解包 ============ */

interface IZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  data: Uint8Array;
}

function readZipEntries(buffer: ArrayBuffer): IZipEntry[] {
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);

  // 从尾部向前找 End Of Central Directory（0x06054b50）
  let eocd = -1;
  const stop = Math.max(0, bytes.length - 66000);
  for (let i = bytes.length - 22; i >= stop; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('不是有效的 xlsx 文件（缺少 zip 结构）');

  const count = view.getUint16(eocd + 10, true);
  let ptr = view.getUint32(eocd + 16, true);
  const entries: IZipEntry[] = [];

  for (let i = 0; i < count; i++) {
    if (ptr + 46 > bytes.length || view.getUint32(ptr, true) !== 0x02014b50) break;
    const method = view.getUint16(ptr + 10, true);
    const compressedSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localOffset = view.getUint32(ptr + 42, true);
    const name = decoder.decode(bytes.subarray(ptr + 46, ptr + 46 + nameLen));

    // 本地文件头里的 extraLen 和中央目录可能不同，必须重新读
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;

    entries.push({
      name,
      method,
      compressedSize,
      data: bytes.subarray(dataStart, dataStart + compressedSize),
    });

    ptr += 46 + nameLen + extraLen + commentLen;
  }

  return entries;
}

/** deflate-raw 解压：浏览器与 Node 都原生支持 DecompressionStream */
async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
  // 复制一份独立的 ArrayBuffer：调用方的 data 往往是整包的 subarray 视图
  const copy = new Uint8Array(data.byteLength);
  copy.set(data);
  const stream = new Blob([copy.buffer])
    .stream()
    .pipeThrough(new DecompressionStream('deflate-raw'));
  const out = await new Response(stream).arrayBuffer();
  return new Uint8Array(out);
}

async function unzip(buffer: ArrayBuffer): Promise<Map<string, Uint8Array>> {
  const map = new Map<string, Uint8Array>();
  for (const entry of readZipEntries(buffer)) {
    if (entry.method === 0) {
      map.set(entry.name, entry.data);
    } else if (entry.method === 8) {
      map.set(entry.name, await inflateRaw(entry.data));
    }
  }
  return map;
}

/* ============ 轻量 XML 取值（xlsx 内部 XML 由 Office 生成，格式稳定） ============ */

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
};

function decodeEntities(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(/&(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);/g, (m) => {
    if (m.startsWith('&#x')) return String.fromCodePoint(parseInt(m.slice(3, -1), 16));
    if (m.startsWith('&#')) return String.fromCodePoint(parseInt(m.slice(2, -1), 10));
    return ENTITIES[m] ?? m;
  });
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`).exec(tag);
  return m ? decodeEntities(m[1]) : null;
}

/** 取某标签（可带前缀）的全部内容块 */
function collect(text: string, tag: string): string[] {
  const out: string[] = [];
  const re = new RegExp(`<${tag}\\b[^>]*?(?:/>|>([\\s\\S]*?)</${tag}>)`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out.push(m[1] ?? '');
  }
  return out;
}

/** 取标签开标签（含属性），用于 readXlsx 里遍历 row / c */
function collectTags(text: string, tag: string): { open: string; inner: string }[] {
  const out: { open: string; inner: string }[] = [];
  const re = new RegExp(`<${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</${tag}>)`, 'g');
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    out.push({ open: m[1] ?? '', inner: m[2] ?? '' });
  }
  return out;
}

/** 取 <t> 文本（富文本单元格会有多个 <t>，需要拼接） */
function textOf(inner: string): string {
  const parts = collect(inner, 't');
  if (parts.length === 0) return '';
  return parts.map((p) => decodeEntities(p.replace(/<[^>]+>/g, ''))).join('');
}

/* ============ 日期处理 ============ */

/** Excel 内置的日期/时间格式编号 */
const BUILTIN_DATE_FMT = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

/** 自定义格式形如 yyyy-mm-dd / m"月"d"日" 等，去掉引号内的字面量后判断是否含日期占位符 */
function isDateFormatCode(code: string): boolean {
  const cleaned = code
    .replace(/"[^"]*"/g, '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/\\./g, '');
  return /[yYdD]/.test(cleaned) || /m{1,2}[^\w]?[dD]/.test(cleaned);
}

/** 解析 styles.xml，得到「样式索引 → 是否日期格式」 */
function readDateStyles(xml: string | undefined): Set<number> {
  const result = new Set<number>();
  if (!xml) return result;

  const customFormats = new Map<number, string>();
  for (const tag of collectTags(xml, 'numFmt')) {
    const id = attr(tag.open, 'numFmtId');
    const code = attr(tag.open, 'formatCode');
    if (id != null && code != null) customFormats.set(Number(id), code);
  }

  // cellXfs 里的顺序就是单元格 s 属性指向的索引
  const cellXfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml);
  if (cellXfs) {
    collectTags(cellXfs[1], 'xf').forEach((xf, index) => {
      const id = Number(attr(xf.open, 'numFmtId') ?? '-1');
      if (BUILTIN_DATE_FMT.has(id)) {
        result.add(index);
      } else if (customFormats.has(id) && isDateFormatCode(customFormats.get(id)!)) {
        result.add(index);
      }
    });
  }
  return result;
}

/** 1899-12-30 起算的序列号 → 本地日期字符串 */
function serialToDate(value: number): string {
  const days = Math.floor(value);
  const fraction = value - days;
  const ms = Math.round((days - 25569) * 86400000);
  const d = new Date(ms);

  // 纯时间（0 < value < 1）
  if (days === 0) {
    const totalMinutes = Math.round(fraction * 1440);
    const hh = String(Math.floor(totalMinutes / 60) % 24).padStart(2, '0');
    const mm = String(totalMinutes % 60).padStart(2, '0');
    return `${hh}:${mm}`;
  }

  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const date = `${y}-${m}-${day}`;
  if (fraction <= 0.0001) return date;

  const totalMinutes = Math.round(fraction * 1440);
  const hh = String(Math.floor(totalMinutes / 60) % 24).padStart(2, '0');
  const mm = String(totalMinutes % 60).padStart(2, '0');
  return `${date} ${hh}:${mm}`;
}

/* ============ 主流程 ============ */

function columnIndex(ref: string | null, fallback: number): number {
  if (!ref) return fallback;
  const letters = /^([A-Z]+)/.exec(ref.toUpperCase());
  if (!letters) return fallback;
  let index = 0;
  for (const ch of letters[1]) index = index * 26 + (ch.charCodeAt(0) - 64);
  return index - 1;
}

function sheetPath(target: string): string {
  const clean = target.replace(/^\/+/, '');
  return clean.startsWith('xl/') ? clean : `xl/${clean}`;
}

/**
 * 读取 xlsx，返回全部工作表（保持工作簿内顺序）。
 * @throws 文件损坏 / 不是 xlsx 时抛错
 */
export async function readXlsx(buffer: ArrayBuffer): Promise<IXlsxSheet[]> {
  const files = await unzip(buffer);

  const sharedStrings: string[] = [];
  const sharedXml = files.get('xl/sharedStrings.xml');
  if (sharedXml) {
    for (const si of collect(decoder.decode(sharedXml), 'si')) {
      sharedStrings.push(textOf(si));
    }
  }

  const dateStyles = readDateStyles(
    files.get('xl/styles.xml') ? decoder.decode(files.get('xl/styles.xml')!) : undefined,
  );

  const workbookXml = files.get('xl/workbook.xml');
  const relsXml = files.get('xl/_rels/workbook.xml.rels');
  if (!workbookXml) throw new Error('不是有效的 xlsx 文件（缺少 workbook.xml）');

  const rels = new Map<string, string>();
  if (relsXml) {
    for (const tag of collectTags(decoder.decode(relsXml), 'Relationship')) {
      const id = attr(tag.open, 'Id');
      const target = attr(tag.open, 'Target');
      if (id && target) rels.set(id, target);
    }
  }

  const sheets: IXlsxSheet[] = [];
  const sheetTags = collectTags(decoder.decode(workbookXml), 'sheet');

  for (let i = 0; i < sheetTags.length; i++) {
    const tag = sheetTags[i].open;
    const name = attr(tag, 'name') ?? `Sheet${i + 1}`;
    const rid = attr(tag, 'r:id') ?? attr(tag, 'id');
    const target = rid ? rels.get(rid) : null;
    const path = target ? sheetPath(target) : `xl/worksheets/sheet${i + 1}.xml`;
    const xmlBytes = files.get(path);
    if (!xmlBytes) continue;

    sheets.push({ name, rows: parseSheet(decoder.decode(xmlBytes), sharedStrings, dateStyles) });
  }

  return sheets;
}

function parseSheet(
  xml: string,
  sharedStrings: string[],
  dateStyles: Set<number>,
): string[][] {
  const sheetData = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml);
  if (!sheetData) return [];

  const rows: string[][] = [];
  let rowIndex = 0;

  for (const row of collectTags(sheetData[1], 'row')) {
    const r = attr(row.open, 'r');
    const targetRow = r ? Number(r) - 1 : rowIndex;
    rowIndex = targetRow + 1;

    const cells: string[] = [];
    let colIndex = 0;

    for (const cell of collectTags(row.inner, 'c')) {
      const col = columnIndex(attr(cell.open, 'r'), colIndex);
      colIndex = col + 1;

      const type = attr(cell.open, 't');
      const styleIndex = attr(cell.open, 's');
      const rawValue = /<v>([\s\S]*?)<\/v>/.exec(cell.inner)?.[1];
      let value = '';

      if (type === 's') {
        value = rawValue != null ? sharedStrings[Number(rawValue)] ?? '' : '';
      } else if (type === 'inlineStr') {
        value = textOf(cell.inner);
      } else if (type === 'str') {
        value = decodeEntities(rawValue ?? '');
      } else if (type === 'b') {
        value = rawValue === '1' ? '是' : '否';
      } else if (type === 'e') {
        value = '';
      } else if (rawValue != null && rawValue !== '') {
        const num = Number(rawValue);
        if (!Number.isNaN(num) && styleIndex != null && dateStyles.has(Number(styleIndex))) {
          value = serialToDate(num);
        } else {
          value = decodeEntities(rawValue);
        }
      }

      cells[col] = value;
    }

    // 补齐空位（数组空洞在 map/join 时会出问题）
    const width = Math.max(cells.length, colIndex);
    for (let i = 0; i < width; i++) {
      if (cells[i] === undefined) cells[i] = '';
    }
    rows[targetRow] = cells;
  }

  const width = rows.reduce((max, row) => Math.max(max, row?.length ?? 0), 0);
  return rows.map((row) => {
    const source = row ?? [];
    const filled = source.slice();
    for (let i = 0; i < width; i++) if (filled[i] === undefined) filled[i] = '';
    return filled;
  });
}
