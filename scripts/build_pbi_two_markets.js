/**
 * Tạo D:\2 thị trường\GLOBAL + VIET NAM — 2 file .pbip, model chuẩn Supabase.
 * node scripts/build_pbi_two_markets.js
 * Mật khẩu DB: nhập trong Power BI (không ghi vào file).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const OUT = path.join('D:', '2 thị trường');
const PG_HOST = 'aws-0-ap-southeast-1.pooler.supabase.com:5432';
const PG_DB = 'postgres';

function uid() {
  return crypto.randomUUID();
}

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function w(filePath, content) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, content, 'utf8');
  console.log('wrote', filePath);
}

function pgLet() {
  return `
    Source = PostgreSQL.Database("${PG_HOST}", "${PG_DB}")`;
}

function loadTableM(schema, item, opts = {}) {
  const { dateFrom, headerDedup, orderIdText } = opts;
  let last = 'T';
  let body = `let${pgLet()},
    T = Source{[Schema="${schema}", Item="${item}"]}[Data]`;
  if (dateFrom) {
    body += `,
    F = Table.SelectRows(T, each [ngay] >= #date(${dateFrom.y}, ${dateFrom.m}, ${dateFrom.d})),
    T2 = F`;
    last = 'T2';
  }
  if (headerDedup) {
    body += `,
    Sorted = Table.Sort(${last}, {{"order_id", Order.Ascending}, {"ngay", Order.Descending}}),
    Dedup = Table.Distinct(Sorted, {"order_id"}),
    T3 = Dedup`;
    last = 'T3';
  }
  if (orderIdText) {
    body += `,
    Typed = Table.TransformColumnTypes(${last}, {{"order_id", type text}}),
    Out = Typed`;
    last = 'Out';
  } else if (last !== 'T') {
    body += `,
    Out = ${last}`;
    last = 'Out';
  } else {
    last = 'T';
  }
  body += `
in
    ${last}`;
  return body;
}

function dimDateM(schema) {
  if (schema === 'vietnam') {
    return `let${pgLet()},
    T = Source{[Schema="vietnam", Item="dim_date"]}[Data],
    Kieu = Table.TransformColumnTypes(T, {{"date_key", type date}})
in
    Kieu`;
  }
  return `let${pgLet()},
    T = Source{[Schema="global", Item="dim_date"]}[Data],
    Kieu = Table.TransformColumnTypes(T, {{"ngay", type date}})
in
    Kieu`;
}

function pgTableM(schema, item) {
  return `let${pgLet()},
    T = Source{[Schema="${schema}", Item="${item}"]}[Data]
in
    T`;
}

function writePlatform(dir, type, displayName) {
  w(
    path.join(dir, '.platform'),
    `${JSON.stringify(
      {
        $schema:
          'https://developer.microsoft.com/json-schemas/fabric/gitIntegration/platformProperties/2.0.0/schema.json',
        metadata: { type, displayName },
        config: { version: '2.0', logicalId: uid() },
      },
      null,
      2,
    )}\n`,
  );
}

function tmdlCol(name, dataType, extra = {}) {
  const lines = [
    `\tcolumn ${name}`,
    `\t\tdataType: ${dataType}`,
  ];
  if (extra.format) lines.push(`\t\tformatString: ${extra.format}`);
  lines.push('\t\tsummarizeBy: none', `\t\tsourceColumn: ${name}`);
  if (dataType === 'dateTime') {
    lines.push('\t\tannotation UnderlyingDateTimeDataType = Date');
  }
  if (extra.hidden) lines.push('\t\tisHidden');
  return `${lines.join('\n')}\n\n`;
}

const COLS = {
  dim_date_global: [
    ['ngay', 'dateTime', { format: 'dd/MM/yyyy' }],
    ['nam', 'int64', { format: '#,0' }],
    ['thang', 'int64', { format: '#,0' }],
    ['ten_thang', 'string', {}],
  ],
  dim_date_vietnam: [
    ['date_key', 'dateTime', { format: 'dd/MM/yyyy' }],
    ['ngay', 'int64', { format: '#,0' }],
    ['nam', 'int64', { format: '#,0' }],
    ['thang', 'int64', { format: '#,0' }],
    ['ten_thang', 'string', {}],
  ],
  dim_kho: [
    ['kho', 'string', {}],
    ['kho_id', 'int64', { format: '#,0' }],
    ['ma_quoc_gia', 'string', {}],
  ],
  dim_spu: [
    ['spu_key', 'string', {}],
    ['ten_san_pham', 'string', {}],
  ],
  fact_ton_kho: [
    ['ngay', 'dateTime', { format: 'dd/MM/yyyy' }],
    ['kho', 'string', {}],
    ['spu_key', 'string', {}],
    ['inventory_qty', 'double', { format: '#,0' }],
    ['inventory_value', 'double', { format: '#,0' }],
    ['import_qty', 'double', { format: '#,0' }],
    ['sell_export_qty', 'double', { format: '#,0' }],
    ['begin_qty', 'double', { format: '#,0' }],
  ],
  fact_doanh_thu: [
    ['ngay', 'dateTime', { format: 'dd/MM/yyyy' }],
    ['kho', 'string', {}],
    ['spu_key', 'string', {}],
    ['so_luong', 'double', { format: '#,0' }],
    ['order_revenue_vnd', 'double', { format: '#,0' }],
    ['don_chot', 'int64', { format: '#,0' }],
  ],
  fact_don_hang: [
    ['ngay', 'dateTime', { format: 'dd/MM/yyyy' }],
    ['kho', 'string', {}],
    ['order_id', 'string', {}],
  ],
  fact_don_hang_ct: [
    ['order_id', 'string', {}],
    ['spu_key', 'string', {}],
    ['ngay', 'dateTime', { format: 'dd/MM/yyyy' }],
    ['kho', 'string', {}],
    ['so_luong', 'double', { format: '#,0' }],
  ],
  fact_don_kho: [
    ['ngay', 'dateTime', { format: 'dd/MM/yyyy' }],
    ['kho', 'string', {}],
    ['don_chot', 'int64', { format: '#,0' }],
    ['so_luong', 'double', { format: '#,0' }],
    ['order_revenue_vnd', 'double', { format: '#,0' }],
  ],
  fact_po: [
    ['ngay', 'dateTime', { format: 'dd/MM/yyyy' }],
    ['spu_key', 'string', {}],
  ],
};

function colsBody(key) {
  return COLS[key].map(([n, t, o]) => tmdlCol(n, t, o || {})).join('');
}

function writeTableTmdl(filePath, tname, colKey, m) {
  const src = m
    .split('\n')
    .map((l) => (l ? `\t\t\t\t${l}` : l))
    .join('\n');
  w(
    filePath,
    `table ${tname}
	lineageTag: ${uid()}

${colsBody(colKey)}
	partition ${tname} = m
		mode: import
		source =
${src}
`,
  );
}

function rels(specs) {
  return specs
    .map(
      (s, i) => `relationship rel_${i}
	fromColumn: ${s.from}.${s.fc}
	toColumn: ${s.to}.${s.tc}

`,
    )
    .join('');
}

function buildMarket(cfg) {
  const { folder, title, schema, dateDimTo, vnDateKey, pages, measures } = cfg;
  const base = path.join(OUT, folder);
  const sm = path.join(base, `${title}.SemanticModel`, 'definition');
  const rp = path.join(base, `${title}.Report`, 'definition');

  writePlatform(path.join(base, `${title}.SemanticModel`), 'SemanticModel', title);
  writePlatform(path.join(base, `${title}.Report`), 'Report', title);
  w(
    path.join(base, `${title}.SemanticModel`, 'definition.pbism'),
    `${JSON.stringify({ version: '4.2', settings: {} })}\n`,
  );
  w(path.join(sm, 'database.tmdl'), 'database\n\tcompatibilityLevel: 1606\n\n');
  ensureDir(path.join(sm, 'cultures'));
  w(path.join(sm, 'cultures', 'en-US.tmdl'), 'cultureInfo en-US\n\n');

  const dimItems = [
    ['dim_date', dimDateM(schema)],
    ['dim_kho', pgTableM(schema, 'dim_kho')],
    ['dim_spu', pgTableM(schema, 'dim_spu')],
  ];

  const factDefs = [
    ['fact_ton_kho', 'fact_ton_kho_moi_nhat', { dateFrom: vnDateKey ? { y: 2025, m: 6, d: 1 } : null }],
    ['fact_doanh_thu', 'fact_doanh_thu_moi_nhat', { dateFrom: vnDateKey ? { y: 2025, m: 6, d: 1 } : null }],
    ['fact_don_hang', 'fact_don_hang_moi_nhat', { dateFrom: vnDateKey ? { y: 2025, m: 6, d: 1 } : null, headerDedup: true, orderIdText: true }],
    ['fact_don_hang_ct', 'fact_don_hang_ct_moi_nhat', { dateFrom: vnDateKey ? { y: 2025, m: 6, d: 1 } : null, orderIdText: true }],
    ['fact_po', 'fact_po_moi_nhat', {}],
  ];
  if (schema === 'global') {
    factDefs.splice(4, 0, ['fact_don_kho', 'fact_don_kho_moi_nhat', {}]);
  }

  const tableNames = [...dimItems.map((d) => d[0]), ...factDefs.map((f) => f[0]), '_KPI'];

  const dimColKey = schema === 'vietnam' ? 'dim_date_vietnam' : 'dim_date_global';
  for (const [tname, m] of dimItems) {
    const ck =
      tname === 'dim_date' ? dimColKey : tname === 'dim_kho' ? 'dim_kho' : 'dim_spu';
    writeTableTmdl(path.join(sm, 'tables', `${tname}.tmdl`), tname, ck, m);
  }

  for (const [short, item, opts] of factDefs) {
    const m = loadTableM(schema, item, opts);
    writeTableTmdl(path.join(sm, 'tables', `${short}.tmdl`), short, short, m);
  }

  w(
    path.join(sm, 'tables', '_KPI.tmdl'),
    `table _KPI
	lineageTag: ${uid()}

${measures}

	partition _KPI = m
		mode: import
		source =
				let Source = #table(type table [X = text], {{"_"}}) in Source
`,
  );

  const dDate = dateDimTo;
  const r = [
    { from: 'fact_ton_kho', fc: 'ngay', to: 'dim_date', tc: dDate },
    { from: 'fact_ton_kho', fc: 'kho', to: 'dim_kho', tc: 'kho' },
    { from: 'fact_ton_kho', fc: 'spu_key', to: 'dim_spu', tc: 'spu_key' },
    { from: 'fact_doanh_thu', fc: 'ngay', to: 'dim_date', tc: dDate },
    { from: 'fact_doanh_thu', fc: 'kho', to: 'dim_kho', tc: 'kho' },
    { from: 'fact_doanh_thu', fc: 'spu_key', to: 'dim_spu', tc: 'spu_key' },
    { from: 'fact_don_hang', fc: 'ngay', to: 'dim_date', tc: dDate },
    { from: 'fact_don_hang', fc: 'kho', to: 'dim_kho', tc: 'kho' },
    { from: 'fact_don_hang_ct', fc: 'spu_key', to: 'dim_spu', tc: 'spu_key' },
    { from: 'fact_don_hang_ct', fc: 'order_id', to: 'fact_don_hang', tc: 'order_id' },
    { from: 'fact_po', fc: 'ngay', to: 'dim_date', tc: dDate },
    { from: 'fact_po', fc: 'spu_key', to: 'dim_spu', tc: 'spu_key' },
  ];
  if (schema === 'global') {
    r.push(
      { from: 'fact_don_kho', fc: 'ngay', to: 'dim_date', tc: dDate },
      { from: 'fact_don_kho', fc: 'kho', to: 'dim_kho', tc: 'kho' },
    );
  }
  w(path.join(sm, 'relationships.tmdl'), rels(r));

  w(
    path.join(sm, 'model.tmdl'),
    `model Model
	culture: en-US
	defaultPowerBIDataSourceVersion: powerBI_V3
	sourceQueryCulture: vi-VN

annotation __PBI_TimeIntelligenceEnabled = 0
annotation PBI_QueryOrder = ${JSON.stringify(tableNames)}

${tableNames.map((t) => `ref table ${t}`).join('\n')}

ref cultureInfo en-US
`,
  );

  w(
    path.join(base, `${title}.pbip`),
    `${JSON.stringify(
      {
        version: '1.0',
        artifacts: [{ report: { path: `${title}.Report` } }],
        settings: { enableAutoRecovery: true },
      },
      null,
      2,
    )}\n`,
  );

  w(
    path.join(base, `${title}.Report`, 'definition.pbir'),
    `${JSON.stringify(
      {
        version: '4.0',
        datasetReference: { byPath: { path: `../${title}.SemanticModel` } },
      },
      null,
      2,
    )}\n`,
  );

  w(
    path.join(rp, 'version.json'),
    `${JSON.stringify(
      {
        $schema:
          'https://developer.microsoft.com/json-schemas/fabric/item/report/definition/versionMetadata/1.0.0/schema.json',
        version: '2.0.0',
      },
      null,
      2,
    )}\n`,
  );

  w(
    path.join(rp, 'report.json'),
    `${JSON.stringify(
      {
        $schema:
          'https://developer.microsoft.com/json-schemas/fabric/item/report/definition/report/3.3.0/schema.json',
        themeCollection: {},
        settings: { useEnhancedTooltips: true },
      },
      null,
      2,
    )}\n`,
  );

  const pageOrder = pages.map((p) => p.id);
  w(
    path.join(rp, 'pages', 'pages.json'),
    `${JSON.stringify(
      {
        $schema:
          'https://developer.microsoft.com/json-schemas/fabric/item/report/definition/pagesMetadata/1.1.0/schema.json',
        pageOrder,
        activePageName: pageOrder[0],
      },
      null,
      2,
    )}\n`,
  );

  for (const p of pages) {
    w(
      path.join(rp, 'pages', p.id, 'page.json'),
      `${JSON.stringify(
        {
          $schema:
            'https://developer.microsoft.com/json-schemas/fabric/item/report/definition/page/2.1.0/schema.json',
          name: p.id,
          displayName: p.name,
          displayOption: 'FitToPage',
          height: 1080,
          width: 1920,
        },
        null,
        2,
      )}\n`,
    );
  }

  w(
    path.join(base, 'MO_TA_MO_FILE.md'),
    `# ${title}

## Mở
1. Power BI Desktop → **File → Open** → \`${title}.pbip\`
2. PostgreSQL: host \`${PG_HOST}\`, database \`${PG_DB}\`
3. User: \`postgres.zqlqgcpktkbnnxqokwbg\` + mật khẩu Supabase (Dashboard → Database)
4. Hỏi relationship → **Close** (model đã nối sẵn)
5. **File → Options → Current File → Data Load** → tắt **Auto date/time**

## Model
- Fact → dim: \`ngay\` → dim_date.**${dDate}**, \`kho\` → dim_kho.\`kho\`, \`spu_key\` → dim_spu.\`spu_key\`
- Đơn: \`fact_don_hang_ct[order_id]\` → \`fact_don_hang[order_id]\` (header đã dedup trong PQ)
${vnDateKey ? '- Vietnam: lọc fact từ 2025-06-01; dim_date dùng **date_key** (không dùng cột ngày số 1–31).' : ''}

## Trang (kéo visual)
| Trang | Gợi ý |
|-------|--------|
| Tổng quan | Slicer \`dim_date\`, card \`_KPI\` |
| Tồn kho | Matrix \`dim_kho\` × SL/GT tồn |
| Doanh thu | Line theo \`dim_date\` |
| Đơn hàng | Bảng \`fact_don_hang\` + SL từ CT |

Schema Supabase: \`${schema}\`.
`,
  );
}

const pages = [
  { id: 'tongquan', name: '1. Tổng quan' },
  { id: 'tonkho', name: '2. Tồn kho' },
  { id: 'doanhthu', name: '3. Doanh thu' },
  { id: 'donhang', name: '4. Đơn hàng' },
];

const measGlobal = `
	measure 'Tồn SL (ngày chọn)' = VAR d = MAX(dim_date[ngay]) RETURN CALCULATE(SUM(fact_ton_kho[inventory_qty]), dim_date[ngay] = d)
		formatString: #,0
	measure 'Giá trị tồn' = VAR d = MAX(dim_date[ngay]) RETURN CALCULATE(SUM(fact_ton_kho[inventory_value]), dim_date[ngay] = d)
		formatString: #,0
	measure 'Doanh thu' = SUM(fact_doanh_thu[order_revenue_vnd])
		formatString: #,0
	measure 'SL bán' = SUM(fact_doanh_thu[so_luong])
		formatString: #,0
	measure 'Đơn chốt' = SUM(fact_doanh_thu[don_chot])
		formatString: #,0
`;

const measVn = `
	measure 'Tồn SL (ngày chọn)' = VAR d = MAX(dim_date[date_key]) RETURN CALCULATE(SUM(fact_ton_kho[inventory_qty]), dim_date[date_key] = d)
		formatString: #,0
	measure 'Giá trị tồn' = VAR d = MAX(dim_date[date_key]) RETURN CALCULATE(SUM(fact_ton_kho[inventory_value]), dim_date[date_key] = d)
		formatString: #,0
	measure 'Doanh thu' = SUM(fact_doanh_thu[order_revenue_vnd])
		formatString: #,0
	measure 'SL bán' = SUM(fact_doanh_thu[so_luong])
		formatString: #,0
	measure 'Đơn chốt' = SUM(fact_doanh_thu[don_chot])
		formatString: #,0
`;

buildMarket({
  folder: 'GLOBAL',
  title: 'GLOBAL',
  schema: 'global',
  dateDimTo: 'ngay',
  vnDateKey: false,
  pages,
  measures: measGlobal,
});

buildMarket({
  folder: 'VIET NAM',
  title: 'VIET NAM',
  schema: 'vietnam',
  dateDimTo: 'date_key',
  vnDateKey: true,
  pages,
  measures: measVn,
});

w(
  path.join(OUT, 'DOC_CHUNG.md'),
  `# Hai file Power BI tách thị trường

| Thư mục | File | Schema |
|---------|------|--------|
| \`GLOBAL\\\` | \`GLOBAL.pbip\` | global |
| \`VIET NAM\\\` | \`VIET NAM.pbip\` | vietnam |

**Không gộp** 2 thị trường trong 1 model → tránh lỗi refresh và nối nhầm dim.

Mật khẩu DB chỉ nhập trong Power BI (không lưu trong project).

Đổi mật khẩu Supabase nếu đã lộ trong chat/email.

Lệnh tạo lại: \`node scripts/build_pbi_two_markets.js\` (từ repo Global_VCB).
`,
);

console.log('\nDone →', OUT);