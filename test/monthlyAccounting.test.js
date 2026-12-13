const test = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');
const { mergeMonth } = require('../services/monthlyAccounting');
const docs = ['a','b'].map(id => ({document_number:'TAX-'+id, accounting_file_id:id, customer_file_id:'private'}));

test('December uses the next year boundary and merges accounting pages in ledger order', async () => {
  const { result, count } = await mergeMonth('2026-12', async path => {
    assert.match(path,/status=eq.issued&document_type=eq.tax_invoice/);
    assert.match(path,/issue_date=gte.2026-12-01&issue_date=lt.2027-01-01/);
    assert.match(path,/order=issue_date.asc,document_number.asc/);
    return docs;
  }, async id => {
    assert.ok(['a','b'].includes(id));
    const file = await PDFDocument.create();
    file.addPage([id === 'a' ? 300 : 400,500]);
    return file.save();
  });
  assert.equal(count,2);
  assert.deepEqual((await PDFDocument.load(result)).getPages().map(p=>p.getWidth()), [300,400]);
});

test('monthly lookup goes past the 500 item history limit before fetching files', async () => {
  const rows = Array.from({length:501}, (_,i) => ({document_number:'TAX-'+i, accounting_file_id:i===500 ? null : 'copy-'+i}));
  const offsets = [];
  await assert.rejects(mergeMonth('2026-12', async path => {
    const offset = Number(new URLSearchParams(path).get('offset'));
    offsets.push(offset);
    return rows.slice(offset,offset+200);
  }), /TAX-500/);
  assert.deepEqual(offsets,[0,200,400]);
});

test('no partial export on missing, duplicate, unreadable or absent copies', async () => {
  await assert.rejects(mergeMonth('2026-13'), {status:400});
  await assert.rejects(mergeMonth('2026-12',async()=>[]), {status:404});
  await assert.rejects(mergeMonth('2026-12',async()=>[docs[0],docs[0]]), {status:409});
  await assert.rejects(mergeMonth('2026-12',async()=>[docs[0],{document_number:'TAX-b'}]), /TAX-b/);
  await assert.rejects(mergeMonth('2026-12',async()=>docs, async()=>Buffer.from('broken')), /TAX-a/);
});

test('a customer appearing in two months gets two headings and separate export buttons', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname,'../web/dashboard.source.html'),'utf8');
  const fields = {};
  const $ = id => fields[id] ||= {value:''};
  const centralBills = ['2026-12-20','2027-01-01','2026-12-01'].map(issue_date => ({
    issue_date,customer_name:'example',document_type:'tax_invoice',status:'issued',document_number:issue_date
  }));
  require('node:vm').runInNewContext(html.slice(html.indexOf('function billCustomerKey'),html.indexOf('var billHistoryRequest')) + '\nbillRenderHistory();',
    { $, centralBills, trialBills:[{id:'trial',document_number:'TEST-TAX-202612-0003',total_amount:2568}], billHistory:[], esc:String, billMoney:String, billDriveLink:()=>'' });
  assert.match($('billTrialList').innerHTML,/data-trial-copy="trial"/);
  assert.doesNotMatch($('billHistorySummary').textContent,/2568/);
  assert.doesNotMatch($('billCentralList').innerHTML,/TAX-202612-0003/);
  const list = $('billCentralList').innerHTML;
  assert.deepEqual([...list.matchAll(/data-export-month="([^"]+)"/g)].map(m=>m[1]),['2027-01','2026-12']);
  assert.equal(list.match(/class="billFlowRow"/g).length,2);
});
