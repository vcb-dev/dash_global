/**
 * Scaffold powerbi/Global_Vietnam_Blend.pbip — blend global + vietnam (không union DB).
 * node scripts/build_pbi_global_vietnam_blend.js
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'powerbi');
const NAME = 'Global_Vietnam_Blend';
const BASE = path.join(ROOT, NAME);
const SM = path.join(BASE + '.SemanticModel', 'definition');
const RP = path.join(BASE + '.Report', 'definition');
const PAGE = 'blendoverview01';

const PG_HOST = 'aws-0-ap-southeast-1.pooler.supabase.com:5432';
const PG_DB = 'postgres';

const pgLet = `
    Source = PostgreSQL.Database("${PG_HOST}", "${PG_DB}")`;

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
}

function w(rel, content) {
  const p = path.join(ROOT, rel);
  ensureDir(path.dirname(p));
  fs.writeFileSync(p, content, 'utf8');
  console.log('wrote', rel);
}

const tonCols = `{"ngay", type date}, {"kho", type text}, {"sku", type text}, {"spu_key", type text}, {"size", type text}, {"begin_qty", type number}, {"import_qty", type number}, {"sell_export_qty", type number}, {"inventory_qty", type number}, {"inventory_value", type number}, {"thi_truong_key", Int64.Type}`;
const dtCols = `{"ngay", type date}, {"kho", type text}, {"sku", type text}, {"spu_key", type text}, {"size", type text}, {"don_chot", Int64.Type}, {"so_luong", type number}, {"order_revenue_vnd", type number}, {"revenue_truoc_hoan", type number}, {"doanh_thu_hoan", type number}, {"thi_truong_key", Int64.Type}`;

function factTonM(schema, key) {
  return `
				let${pgLet},
				    Raw = Source{[Schema="${schema}", Item="fact_ton_kho_moi_nhat"]}[Data],
				    Drop = Table.RemoveColumns(Raw, {"lan_tai"}, MissingField.Ignore),
				    AddKey = Table.AddColumn(Drop, "thi_truong_key", each ${key}, Int64.Type),
				    Kieu = Table.TransformColumnTypes(AddKey, {${tonCols}})
				in Kieu`;
}

function factDtM(schema, key) {
  return `
				let${pgLet},
				    Raw = Source{[Schema="${schema}", Item="fact_doanh_thu_moi_nhat"]}[Data],
				    Drop = Table.RemoveColumns(Raw, {"lan_tai"}, MissingField.Ignore),
				    AddKey = Table.AddColumn(Drop, "thi_truong_key", each ${key}, Int64.Type),
				    Kieu = Table.TransformColumnTypes(AddKey, {${dtCols}})
				in Kieu`;
}

w(`${NAME}.pbip`, JSON.stringify({
  version: '1.0',
  artifacts: [{ report: { path: `${NAME}.Report` } }],
  settings: { enableAutoRecovery: true },
}, null, 2) + '\n');

w(`${NAME}.SemanticModel/.platform`, JSON.stringify({
  $schema: 'https://developer.microsoft.com/json-schemas/fabric/gitIntegration/platformProperties/2.0.0/schema.json',
  metadata: { type: 'SemanticModel', displayName: NAME },
  config: { version: '2.0', logicalId: 'a1b2c3d4-e5f6-7890-abcd-ef1234567890' },
}, null, 2) + '\n');

w(`${NAME}.SemanticModel/definition.pbism`, JSON.stringify({ version: '4.2', settings: {} }, null, 2) + '\n');
w(`${NAME}.SemanticModel/definition/database.tmdl`, 'database\n\tcompatibilityLevel: 1606\n\n');
w(`${NAME}.SemanticModel/definition/cultures/en-US.tmdl`, 'cultureInfo en-US\n\n');

w(`${NAME}.SemanticModel/definition/model.tmdl`, `model Model
	culture: en-US
	defaultPowerBIDataSourceVersion: powerBI_V3
	sourceQueryCulture: vi-VN

annotation PBI_QueryOrder = ["dim_thi_truong","dim_date","fact_ton_global","fact_ton_vietnam","fact_dt_global","fact_dt_vietnam","_KPI"]

ref table dim_thi_truong
ref table dim_date
ref table fact_ton_global
ref table fact_ton_vietnam
ref table fact_dt_global
ref table fact_dt_vietnam
ref table _KPI

ref cultureInfo en-US
`);

w(`${NAME}.SemanticModel/definition/relationships.tmdl`, `relationship rel_date_ton_g
	fromColumn: fact_ton_global.ngay
	toColumn: dim_date.ngay

relationship rel_date_ton_v
	fromColumn: fact_ton_vietnam.ngay
	toColumn: dim_date.ngay

relationship rel_date_dt_g
	fromColumn: fact_dt_global.ngay
	toColumn: dim_date.ngay

relationship rel_date_dt_v
	fromColumn: fact_dt_vietnam.ngay
	toColumn: dim_date.ngay

relationship rel_mk_ton_g
	fromColumn: fact_ton_global.thi_truong_key
	toColumn: dim_thi_truong.thi_truong_key

relationship rel_mk_ton_v
	fromColumn: fact_ton_vietnam.thi_truong_key
	toColumn: dim_thi_truong.thi_truong_key

relationship rel_mk_dt_g
	fromColumn: fact_dt_global.thi_truong_key
	toColumn: dim_thi_truong.thi_truong_key

relationship rel_mk_dt_v
	fromColumn: fact_dt_vietnam.thi_truong_key
	toColumn: dim_thi_truong.thi_truong_key
`);

w(`${NAME}.SemanticModel/definition/tables/dim_thi_truong.tmdl`, `table dim_thi_truong
	lineageTag: d1111111-1111-4111-8111-111111111101

	column thi_truong_key
		dataType: int64
		isKey
		formatString: 0
		lineageTag: d1111111-1111-4111-8111-111111111102
		summarizeBy: none
		sourceColumn: thi_truong_key

	column thi_truong
		dataType: string
		lineageTag: d1111111-1111-4111-8111-111111111103
		summarizeBy: none
		sourceColumn: thi_truong

	column nguon
		dataType: string
		lineageTag: d1111111-1111-4111-8111-111111111104
		summarizeBy: none
		sourceColumn: nguon

	partition dim_thi_truong = m
		mode: import
		source =
				let
				    Source = #table(
				        type table [thi_truong_key = Int64.Type, thi_truong = text, nguon = text],
				        {{1, "Global (POS)", "global"}, {2, "Việt Nam (Sapo)", "vietnam"}}
				    )
				in
				    Source
`);

// dim_date - copy structure simplified from global
w(`${NAME}.SemanticModel/definition/tables/dim_date.tmdl`, `table dim_date
	lineageTag: d2222222-2222-4222-8222-222222222201
	dataCategory: Time

	column ngay
		dataType: dateTime
		isKey
		formatString: dd/MM/yyyy
		lineageTag: d2222222-2222-4222-8222-222222222202
		summarizeBy: none
		sourceColumn: ngay
		annotation UnderlyingDateTimeDataType = Date

	column nam
		dataType: int64
		formatString: 0
		lineageTag: d2222222-2222-4222-8222-222222222203
		summarizeBy: none
		sourceColumn: nam

	column thang
		dataType: int64
		formatString: 0
		lineageTag: d2222222-2222-4222-8222-222222222204
		summarizeBy: none
		sourceColumn: thang

	column ten_thang
		dataType: string
		lineageTag: d2222222-2222-4222-8222-222222222205
		summarizeBy: none
		sourceColumn: ten_thang

	partition dim_date = m
		mode: import
		source =
				let${pgLet},
				    Nguon = Source{[Schema="global", Item="dim_date"]}[Data],
				    Kieu = Table.TransformColumnTypes(Nguon, {{"ngay", type date}, {"nam", Int64.Type}, {"thang", Int64.Type}, {"ten_thang", type text}})
				in
				    Kieu
`);

function tonTable(name, schema, key, tag) {
  const c = (n) => `${tag.slice(0, -2)}${String(n).padStart(2, '0')}`;
  return `table ${name}
	lineageTag: ${tag}

	column ngay
		dataType: dateTime
		formatString: dd/MM/yyyy
		lineageTag: ${c(1)}
		summarizeBy: none
		sourceColumn: ngay
		annotation UnderlyingDateTimeDataType = Date

	column kho
		dataType: string
		lineageTag: ${c(2)}
		summarizeBy: none
		sourceColumn: kho

	column spu_key
		dataType: string
		lineageTag: ${c(3)}
		summarizeBy: none
		sourceColumn: spu_key

	column inventory_qty
		dataType: double
		formatString: #,0
		lineageTag: ${c(4)}
		summarizeBy: none
		sourceColumn: inventory_qty

	column inventory_value
		dataType: double
		formatString: #,0
		lineageTag: ${c(5)}
		summarizeBy: none
		sourceColumn: inventory_value

	column import_qty
		dataType: double
		formatString: #,0
		lineageTag: ${c(6)}
		summarizeBy: none
		sourceColumn: import_qty

	column sell_export_qty
		dataType: double
		formatString: #,0
		lineageTag: ${c(7)}
		summarizeBy: none
		sourceColumn: sell_export_qty

	column thi_truong_key
		dataType: int64
		formatString: 0
		lineageTag: ${c(8)}
		summarizeBy: none
		sourceColumn: thi_truong_key

	partition ${name} = m
		mode: import
		source =${factTonM(schema, key)}
`;
}

function dtTable(name, schema, key, tag) {
  const c = (n) => `${tag.slice(0, -2)}${String(n).padStart(2, '0')}`;
  return `table ${name}
	lineageTag: ${tag}

	column ngay
		dataType: dateTime
		formatString: dd/MM/yyyy
		lineageTag: ${c(1)}
		summarizeBy: none
		sourceColumn: ngay
		annotation UnderlyingDateTimeDataType = Date

	column kho
		dataType: string
		lineageTag: ${c(2)}
		summarizeBy: none
		sourceColumn: kho

	column spu_key
		dataType: string
		lineageTag: ${c(3)}
		summarizeBy: none
		sourceColumn: spu_key

	column so_luong
		dataType: double
		formatString: #,0
		lineageTag: ${c(4)}
		summarizeBy: none
		sourceColumn: so_luong

	column order_revenue_vnd
		dataType: double
		formatString: #,0
		lineageTag: ${c(5)}
		summarizeBy: none
		sourceColumn: order_revenue_vnd

	column don_chot
		dataType: int64
		formatString: 0
		lineageTag: ${c(6)}
		summarizeBy: none
		sourceColumn: don_chot

	column thi_truong_key
		dataType: int64
		formatString: 0
		lineageTag: ${c(7)}
		summarizeBy: none
		sourceColumn: thi_truong_key

	partition ${name} = m
		mode: import
		source =${factDtM(schema, key)}
`;
}

w(`${NAME}.SemanticModel/definition/tables/fact_ton_global.tmdl`, tonTable('fact_ton_global', 'global', 1, 'f3333333-3333-4333-8333-333333333301'));
w(`${NAME}.SemanticModel/definition/tables/fact_ton_vietnam.tmdl`, tonTable('fact_ton_vietnam', 'vietnam', 2, 'f4444444-4444-4444-8444-444444444401'));
w(`${NAME}.SemanticModel/definition/tables/fact_dt_global.tmdl`, dtTable('fact_dt_global', 'global', 1, 'f5555555-5555-4555-8555-555555555501'));
w(`${NAME}.SemanticModel/definition/tables/fact_dt_vietnam.tmdl`, dtTable('fact_dt_vietnam', 'vietnam', 2, 'f6666666-6666-4666-8666-666666666601'));

w(`${NAME}.SemanticModel/definition/tables/_KPI.tmdl`, `table _KPI
	lineageTag: k7777777-7777-4777-8777-777777777701

	measure 'Tồn SL (cuối ngày chọn)' =
			VAR d = MAX(dim_date[ngay])
			RETURN
			CALCULATE(SUM(fact_ton_global[inventory_qty]), dim_date[ngay] = d)
			+ CALCULATE(SUM(fact_ton_vietnam[inventory_qty]), dim_date[ngay] = d)
		formatString: #,0
		lineageTag: k7777777-7777-4777-8777-777777777702

	measure 'Giá trị tồn' =
			VAR d = MAX(dim_date[ngay])
			RETURN
			CALCULATE(SUM(fact_ton_global[inventory_value]), dim_date[ngay] = d)
			+ CALCULATE(SUM(fact_ton_vietnam[inventory_value]), dim_date[ngay] = d)
		formatString: #,0
		lineageTag: k7777777-7777-4777-8777-777777777703

	measure 'Doanh thu' = SUM(fact_dt_global[order_revenue_vnd]) + SUM(fact_dt_vietnam[order_revenue_vnd])
		formatString: #,0
		lineageTag: k7777777-7777-4777-8777-777777777704

	measure 'SL bán' = SUM(fact_dt_global[so_luong]) + SUM(fact_dt_vietnam[so_luong])
		formatString: #,0
		lineageTag: k7777777-7777-4777-8777-777777777705

	measure 'Đơn chốt' = SUM(fact_dt_global[don_chot]) + SUM(fact_dt_vietnam[don_chot])
		formatString: #,0
		lineageTag: k7777777-7777-4777-8777-777777777706

	partition _KPI = m
		mode: import
		source =
				let Source = #table(type table [X = text], {{"_"}}) in Source
`);

w(`${NAME}.Report/.platform`, JSON.stringify({
  $schema: 'https://developer.microsoft.com/json-schemas/fabric/gitIntegration/platformProperties/2.0.0/schema.json',
  metadata: { type: 'Report', displayName: NAME },
  config: { version: '2.0', logicalId: 'b2c3d4e5-f6a7-8901-bcde-f23456789012' },
}, null, 2) + '\n');

w(`${NAME}.Report/definition.pbir`, JSON.stringify({
  version: '4.0',
  datasetReference: { byPath: { path: `../${NAME}.SemanticModel` } },
}, null, 2) + '\n');

w(`${NAME}.Report/definition/report.json`, JSON.stringify({
  $schema: 'https://developer.microsoft.com/json-schemas/fabric/item/report/definition/report/3.3.0/schema.json',
  themeCollection: {},
  settings: { useEnhancedTooltips: true },
}, null, 2) + '\n');

w(`${NAME}.Report/definition/pages/pages.json`, JSON.stringify({
  $schema: 'https://developer.microsoft.com/json-schemas/fabric/item/report/definition/pagesMetadata/1.1.0/schema.json',
  pageOrder: [PAGE],
  activePageName: PAGE,
}, null, 2) + '\n');

w(`${NAME}.Report/definition/pages/${PAGE}/page.json`, JSON.stringify({
  $schema: 'https://developer.microsoft.com/json-schemas/fabric/item/report/definition/page/2.1.0/schema.json',
  name: PAGE,
  displayName: 'Global + Việt Nam (blend)',
  displayOption: 'FitToPage',
  height: 1080,
  width: 1920,
}, null, 2) + '\n');

w(`${NAME}/MO_TA_BLEND.md`, `# Global + Việt Nam trong một Power BI (blend)

## Mở file
1. Power BI Desktop → **File → Open → Browse**
2. Chọn \`${NAME}.pbip\` trong thư mục \`powerbi/\`
3. Khi hỏi **PostgreSQL**: Database = \`postgres\`, chế độ **Import**
4. **Credentials**: user \`postgres\` + mật khẩu database Supabase (Settings → Database)

Host mặc định trong model: \`${PG_HOST}\` — đổi trong **Transform data** nếu project khác.

## Mô hình (Model view)
- **dim_date** — cầu nối **ngày** (lịch từ \`global.dim_date\`)
- **dim_thi_truong** — cầu nối **thị trường** (Global / Việt Nam)
- **fact_ton_global** / **fact_ton_vietnam** — tồn từ \`*_moi_nhat\`, cột \`thi_truong_key\` = 1 hoặc 2
- **fact_dt_global** / **fact_dt_vietnam** — doanh thu tương tự
- **_KPI** — measure tổng (đã cộng 2 fact; slicer thị trường vẫn lọc đúng)

**Không** union trên Supabase — blend bằng quan hệ star.

## Trang báo cáo (làm 2 phút)
1. Slicer: \`dim_thi_truong[thi_truong]\`
2. Slicer: \`dim_date[ngay]\` hoặc \`dim_date[ten_thang]\`
3. Card: \`_KPI[Tồn SL (cuối ngày chọn)]\`, \`_KPI[Doanh thu]\`
4. Matrix: Hàng = \`dim_thi_truong[thi_truong]\`, Cột = measure; hoặc line chart theo \`dim_date[ngay]\` + Legend \`dim_thi_truong[thi_truong]\`

## Refresh
Home → **Refresh** sau mỗi lần sync POS/Sapo lên Supabase.
`);

console.log('\nDone. Open:', path.join(ROOT, `${NAME}.pbip`));