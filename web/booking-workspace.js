(function () {
  'use strict';
  var cars = [], editingCarId = '', bookingOptions = { channels: [], locations: [] }, bookingSettings = { late_free_minutes: 60 };
  var enumDefaults = {
    channels: ['LINE OA', 'LINE', 'Facebook', 'โทรศัพท์', 'Walk-in', 'Partner / Agent', 'Direct / Dashboard'],
    locations: ['สนามบินสุราษฎร์ธานี', 'ตัวเมืองสุราษฎร์ธานี', 'ท่าเรือดอนสัก', 'สนามบินนครศรีธรรมราช', 'โรงแรมในสุราษฎร์ธานี']
  };
  function by(id) { return document.getElementById(id); }
  function esc(value) { return String(value == null ? '' : value).replace(/[&<>'"]/g, function (c) { return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[c]; }); }
  function money(value) { var n = Number(value); return Number.isFinite(n) && n >= 0 ? n : 0; }
  function token() { try { return sessionStorage.getItem('rd_edit_token') || ''; } catch (e) { return ''; } }
  function localNow() { var d = new Date(Date.now() + 7 * 3600000); return d.toISOString().slice(0, 16); }
  function validateBookingForm(form) {
    var required = [
      ['booking_channel', 'เลือกช่องทางการจอง'], ['customer_name', 'กรอกชื่อลูกค้า'], ['customer_phone', 'กรอกเบอร์โทรลูกค้า'],
      ['car_id', 'เลือกรถคันจริง'], ['pickup_date', 'เลือกวันส่งรถ'], ['pickup_time', 'เลือกเวลาส่งรถ'],
      ['return_date', 'เลือกวันคืนรถ'], ['return_time', 'เลือกเวลาคืนรถ'], ['pickup_location', 'เลือกสถานที่ส่งรถ'],
      ['return_location', 'เลือกสถานที่คืนรถ'], ['edit_token', 'กรอกรหัสผู้ดูแล']
    ];
    for (var i = 0; i < required.length; i++) {
      var field = form.elements[required[i][0]];
      if (!String(field && field.value || '').trim()) return { field: field, message: required[i][1] };
    }
    var email = String(form.elements.customer_email.value || '').trim();
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { field: form.elements.customer_email, message: 'อีเมลไม่ถูกต้อง กรุณาแก้ไขหรือลบออกหากไม่ต้องการระบุ' };
    var rate = Number(form.elements.daily_rate.value);
    if (!Number.isFinite(rate) || rate <= 0) return { field: form.elements.daily_rate, message: 'กรอกราคาต่อวันให้มากกว่า 0 บาทก่อนบันทึก' };
    var moneyFields = [['booking_deposit', 'ยอดโอนจอง'], ['security_deposit', 'เงินมัดจำ'], ['delivery_fee', 'ค่ารับ-ส่ง']];
    for (var j = 0; j < moneyFields.length; j++) {
      var moneyField = form.elements[moneyFields[j][0]], amount = Number(moneyField.value);
      if (moneyField.value === '' || !Number.isFinite(amount) || amount < 0) return { field: moneyField, message: 'ตรวจสอบช่อง' + moneyFields[j][1] + ' ต้องเป็นตัวเลขตั้งแต่ 0 บาทขึ้นไป' };
    }
    if (form.elements.wants_tax_invoice.checked && !String(form.elements.tax_company_name.value || '').trim()) return { field: form.elements.tax_company_name, message: 'กรอกชื่อบริษัทสำหรับใบกำกับภาษี' };
    var duration = window.RentalBookingMath.calculate({ pickup_date: form.elements.pickup_date.value, pickup_time: form.elements.pickup_time.value, return_date: form.elements.return_date.value, return_time: form.elements.return_time.value });
    if (!duration.validDuration) return { field: form.elements.return_date, message: 'วันและเวลาคืนรถต้องอยู่หลังวันและเวลาส่งรถ' };
    return null;
  }
  function shortFileName(value) { return String(value || '').trim().replace(/[^A-Za-z0-9._-]+/g, '-').replace(/-+/g, '-').replace(/^-+|-+$/g, '').slice(0, 70) || 'booking'; }
  function formatMoney(value) { return money(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function formatSignedMoney(value) { var amount = Number(value) || 0; return (amount < 0 ? '-' : '') + Math.abs(amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function documentBookingData(input) {
    var data = Object.assign({}, input || {});
    data.pickup_date = data._p || data.pickup_on || data.pickup_date || '';
    data.return_date = data._r || data.return_on || data.return_date || '';
    data.pickup_time = data._pt || data.pickup_time || '';
    data.return_time = data._rt || data.return_time || '';
    return data;
  }
  function missingDocumentFields(input) {
    var data = documentBookingData(input), fields = [
      ['booking_no', 'เลขที่ใบจอง'], ['customer_name', 'ชื่อลูกค้า'], ['car', 'รถคันที่จอง'],
      ['pickup_date', 'วันรับรถ'], ['pickup_time', 'เวลารับรถ'], ['pickup_location', 'สถานที่รับรถ'],
      ['return_date', 'วันคืนรถ'], ['return_time', 'เวลาคืนรถ'], ['return_location', 'สถานที่คืนรถ']
    ];
    if (!(Number(data.daily_rate) > 0 || Number(data.service_total) > 0)) fields.push(['__price__', 'ราคาค่าเช่าหรือยอดบริการ']);
    return fields.filter(function (field) { return field[0] === '__price__' ? !(Number(data.daily_rate) > 0 || Number(data.service_total) > 0) : !String(data[field[0]] || '').trim(); }).map(function (field) { return field[1]; });
  }
  function bookingCompanyProfile() {
    // Booking confirmations use the approved Jiraporn Car Rent identity, rather
    // than an unrelated billing profile which may have been saved in this browser.
    return { name: 'ห้างหุ้นส่วนจำกัด จิราพร คาร์เร้นท์ ( JIRAPORNCARRET )', address: '21 หมู่ที่ 3 ตำบลหัวเตย อำเภอพุนพิน จังหวัดสุราษฎร์ธานี 84130', tax: '0843566002448', phone: '095-032-8080 , 062-928-1405', logo: '/assets/jiraporn-car-rent-logo.png' };
  }
  function loadCanvasImage(source) {
    return new Promise(function (resolve) {
      if (!source) return resolve(null);
      var image = new Image(); image.crossOrigin = 'anonymous'; image.onload = function () { resolve(image); }; image.onerror = function () { resolve(null); }; image.src = source;
    });
  }
  function drawContain(ctx, image, x, y, width, height) {
    if (!image) return false;
    var scale = Math.min(width / image.width, height / image.height), w = image.width * scale, h = image.height * scale;
    ctx.drawImage(image, x + (width - w) / 2, y + (height - h) / 2, w, h); return true;
  }
  function englishBookingLocation(value) {
    var locations = { 'สนามบินสุราษฎร์ธานี': 'Surat Thani Airport', 'ตัวเมืองสุราษฎร์ธานี': 'Surat Thani City', 'ท่าเรือดอนสัก': 'Donsak Pier', 'สนามบินนครศรีธรรมราช': 'Nakhon Si Thammarat Airport', 'โรงแรมในสุราษฎร์ธานี': 'Hotel in Surat Thani', 'ไม่ระบุสถานที่': 'Not specified' };
    return locations[String(value || '').trim()] || value || 'Not specified';
  }
  function englishVehicleName(value) {
    var parts = String(value || '').split(/\s*[·|]\s*/).filter(function (part) { return part && !/[ก-๙]/.test(part); });
    return parts.join(' · ') || value || 'Not specified';
  }
  function vehicleModelName(data, language) {
    var model = String(data && (data.car_model || data.model) || data && data.car || '').split(/\s*[·|]\s*/)[0].trim();
    return language === 'en' ? (englishVehicleName(model) || 'Not specified') : (model || 'ไม่ระบุรุ่นรถ');
  }
  function addVehicleDetails(data) {
    var result = Object.assign({}, data || {}), vehicle = cars.find(function (car) { return String(car.id) === String(result.car_id || ''); });
    if (vehicle) {
      result.car_model = vehicle.model || result.car_model || '';
      result.car_image_url = result.car_image_url || vehicle.image_url || '';
    }
    return result;
  }
  async function bookingTemplateCanvas(input, language) {
    var data = documentBookingData(input), company = bookingCompanyProfile(), isThai = language === 'th', logo = await loadCanvasImage(company.logo), carPhoto = await loadCanvasImage(data.car_image_url), width = 1240, height = 1754, margin = 70, canvas = document.createElement('canvas'), ctx = canvas.getContext('2d');
    canvas.width = width; canvas.height = height; ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, width, height); ctx.textBaseline = 'top';
    function font(size, bold) { ctx.font = (bold ? '700 ' : '400 ') + size + 'px Arial, "Noto Sans Thai", sans-serif'; }
    function text(value, x, y, size, bold, color, align) { font(size, bold); ctx.fillStyle = color || '#101820'; ctx.textAlign = align || 'left'; ctx.fillText(String(value == null || value === '' ? '-' : value), x, y); ctx.textAlign = 'left'; }
    function line(x1, y1, x2, y2, size) { ctx.strokeStyle = '#161616'; ctx.lineWidth = size || 2; ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
    function box(x, y, w, h, size) { ctx.strokeStyle = '#161616'; ctx.lineWidth = size || 2; ctx.strokeRect(x, y, w, h); }
    function wrap(value, x, y, maxWidth, size, bold, color, gap, maxRows) { font(size, bold); ctx.fillStyle = color || '#101820'; var source = String(value == null || value === '' ? '-' : value), rows = []; source.split(/\n/).forEach(function (paragraph) { var spaced = paragraph.includes(' '), words = spaced ? paragraph.split(/\s+/) : Array.from(paragraph), row = ''; words.forEach(function (word) { var units = ctx.measureText(word).width > maxWidth ? Array.from(word) : [word]; units.forEach(function (unit, partIndex) { var separator = spaced && partIndex === 0 && row ? ' ' : '', next = row + separator + unit; if (ctx.measureText(next).width > maxWidth && row) { rows.push(row); row = unit; } else row = next; }); }); if (row) rows.push(row); }); var limit = maxRows || 99, lineGap = gap || size * 1.32; ctx.save(); ctx.beginPath(); ctx.rect(x, y, maxWidth, lineGap * Math.min(rows.length, limit) + size); ctx.clip(); rows.slice(0, limit).forEach(function (entry, index) { ctx.fillText(entry, x, y + index * lineGap); }); ctx.restore(); return Math.min(rows.length, limit) * lineGap; }
    function fitText(value, x, y, maxWidth, size, minSize, bold, color, align) { var content = String(value == null || value === '' ? '-' : value), current = size; font(current, bold); while (current > minSize && ctx.measureText(content).width > maxWidth) { current -= 1; font(current, bold); } ctx.save(); ctx.beginPath(); ctx.rect(align === 'right' ? x - maxWidth : align === 'center' ? x - maxWidth / 2 : x, y, maxWidth, current * 1.5); ctx.clip(); text(content, x, y, current, bold, color, align); ctx.restore(); return current; }
    function labelValue(label, value, x, y, labelSize, valueColor, maxWidth) { text(label, x, y, labelSize || 22, true); var offset = ctx.measureText(label).width + 12; wrap(value, x + offset, y, Math.max(30, (maxWidth || 560) - offset), labelSize || 22, false, valueColor || '#be1515', (labelSize || 22) * 1.25, 2); }
    function stat(value, label, x, y, w) { text(String(value), x + w / 2, y, 36, true, '#0b4981', 'center'); text(label, x + w / 2, y + 46, 17, true, '#425566', 'center'); }
    function clippedContain(image, x, y, w, h) { ctx.save(); ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip(); drawContain(ctx, image, x, y, w, h); ctx.restore(); }
    var totals = window.RentalBookingMath.calculate(data), chargedDays = totals.billableDays, days = totals.days, hours = totals.hours, mins = totals.minutes, dailyRate = totals.dailyRate, deliveryFee = totals.deliveryFee, serviceTotal = totals.serviceTotal, security = totals.securityDeposit, showVat = Boolean(data.wants_tax_invoice), vat = totals.vat, showWht = Boolean(data.withhold_tax_5), wht = totals.withholding, rentalTotal = totals.rentalTotal, advance = totals.bookingAdvance, balance = Math.max(0, totals.amountDue), locale = isThai ? 'th-TH' : 'en-GB', x = margin, w = width - margin * 2, right = x + w, mid = x + w / 2;
    if (!totals.validDuration) throw new Error(isThai ? 'วันและเวลาในใบจองไม่ถูกต้อง' : 'Booking pickup/return date or time is invalid');
    if (!drawContain(ctx, logo, x, 54, 142, 142)) { box(x, 54, 142, 142, 2); text('JIRAPORN', x + 71, 103, 16, true, '#0b4981', 'center'); text('CAR RENT', x + 71, 128, 16, true, '#0b4981', 'center'); }
    var companyName = (isThai ? company.name : 'JIRAPORN CAR RENT LIMITED PARTNERSHIP').replace(/\s+/g, ' ').trim(), companyAddress = isThai ? company.address : '21 Moo 3, Hua Toei, Phunphin, Surat Thani 84130, Thailand';
    var companyNameX = x + 165, titleWidth = 330, titleX = right - titleWidth, companyWidth = titleX - companyNameX - 18;
    fitText(companyName, companyNameX, 70, companyWidth, isThai ? 26 : 23, 15, true, '#112c43');
    wrap(companyAddress, companyNameX, 112, companyWidth, 17, false, '#243e52', 22, 2);
    fitText((isThai ? 'โทร ' : 'Tel. ') + company.phone + '  |  ' + (isThai ? 'เลขประจำตัวผู้เสียภาษี ' : 'Tax ID ') + company.tax, companyNameX, 160, companyWidth, 15, 12, true, '#243e52');
    fitText(isThai ? 'ใบจองรถเช่า' : 'CAR RENTAL BOOKING', right, 68, titleWidth, 31, 18, true, '#0b4981', 'right'); fitText(isThai ? 'Booking Confirmation' : 'Booking confirmation', right, 111, titleWidth, 18, 13, false, '#425566', 'right');
    ctx.fillStyle = '#0b4981'; ctx.fillRect(x, 232, w, 8);
    var infoY = 270, cardH = 198, durationX = x + 650, durationW = right - durationX; box(x, infoY, 620, cardH, 2); text(isThai ? 'ข้อมูลผู้เช่า' : 'Renter details', x + 18, infoY + 18, 23, true, '#0b4981'); labelValue(isThai ? 'ชื่อ :' : 'Name:', data.customer_name, x + 18, infoY + 61, 20, '#0b26d6'); if (data.customer_phone) labelValue(isThai ? 'โทร :' : 'Phone:', data.customer_phone, x + 18, infoY + 96, 20, '#0b26d6'); if (showVat && data.tax_company_name) labelValue(isThai ? 'ชื่อบริษัท :' : 'Company:', data.tax_company_name, x + 18, infoY + 131, 18, '#0b26d6'); else if (data.customer_email) labelValue(isThai ? 'อีเมล :' : 'Email:', data.customer_email, x + 18, infoY + 131, 18, '#0b26d6');
    box(durationX, infoY, durationW, cardH, 2); text(isThai ? 'ระยะเวลาเช่า' : 'Rental duration', durationX + durationW / 2, infoY + 17, 23, true, '#0b4981', 'center'); line(durationX, infoY + 57, durationX + durationW, infoY + 57); line(durationX + durationW / 3, infoY + 57, durationX + durationW / 3, infoY + 158); line(durationX + durationW * 2 / 3, infoY + 57, durationX + durationW * 2 / 3, infoY + 158); stat(days, isThai ? 'วัน' : 'Days', durationX, infoY + 73, durationW / 3); stat(hours, isThai ? 'ชั่วโมง' : 'Hours', durationX + durationW / 3, infoY + 73, durationW / 3); stat(mins, isThai ? 'นาที' : 'Minutes', durationX + durationW * 2 / 3, infoY + 73, durationW / 3); line(durationX, infoY + 158, durationX + durationW, infoY + 158); fitText(isThai ? 'คิดเป็นจำนวน: ' + chargedDays + ' วัน' : 'Charged days: ' + chargedDays + (chargedDays === 1 ? ' day' : ' days'), durationX + 15, infoY + 163, durationW - 30, 19, 16, true, '#101820'); fitText(isThai ? 'เวลาคืนรถผ่อนผันฟรี ' + Math.floor(totals.lateFreeMinutes / 60) + ' ชม. ' + (totals.lateFreeMinutes % 60) + ' นาที' : 'Free return grace: ' + (totals.lateFreeMinutes / 60) + ' hour(s)', durationX + 15, infoY + 183, durationW - 30, 14, 11, false, '#425566');
    var pickupLocation = isThai ? data.pickup_location : englishBookingLocation(data.pickup_location), returnLocation = isThai ? data.return_location : englishBookingLocation(data.return_location);
    var tripY = 492, tripH = 288; box(x, tripY, w, tripH, 2); line(mid, tripY, mid, tripY + tripH); text(isThai ? 'PICK UP / รับรถ' : 'PICK UP', x + 20, tripY + 18, 23, true, '#0b4981'); text(isThai ? 'RETURN / คืนรถ' : 'RETURN', mid + 20, tripY + 18, 23, true, '#0b4981'); text(isThai ? 'วันที่' : 'Date', x + 20, tripY + 67, 18, true, '#425566'); text(data.pickup_date ? new Date(data.pickup_date + 'T12:00:00+07:00').toLocaleDateString(locale, { timeZone: 'Asia/Bangkok' }) : '-', x + 20, tripY + 94, 25, true, '#b51e1e'); text(isThai ? 'เวลา' : 'Time', x + 20, tripY + 133, 18, true, '#425566'); text(data.pickup_time || '-', x + 20, tripY + 159, 25, true, '#b51e1e'); text(isThai ? 'สถานที่รับรถ' : 'Pickup location', x + 20, tripY + 198, 18, true, '#425566'); wrap(pickupLocation, x + 20, tripY + 223, mid - x - 40, 18, true, '#b51e1e', 22, 2); text(isThai ? 'วันที่' : 'Date', mid + 20, tripY + 67, 18, true, '#425566'); text(data.return_date ? new Date(data.return_date + 'T12:00:00+07:00').toLocaleDateString(locale, { timeZone: 'Asia/Bangkok' }) : '-', mid + 20, tripY + 94, 25, true, '#b51e1e'); text(isThai ? 'เวลา' : 'Time', mid + 20, tripY + 133, 18, true, '#425566'); text(data.return_time || '-', mid + 20, tripY + 159, 25, true, '#b51e1e'); text(isThai ? 'สถานที่คืนรถ' : 'Return location', mid + 20, tripY + 198, 18, true, '#425566'); wrap(returnLocation, mid + 20, tripY + 223, right - mid - 40, 18, true, '#b51e1e', 22, 2);
    var detailY = 792, detailH = 328; box(x, detailY, w, detailH, 2); line(mid, detailY, mid, detailY + detailH); text(isThai ? 'รายละเอียดการชำระเงิน' : 'Payment details', x + 18, detailY + 16, 21, true, '#0b4981');
    var payments = dailyRate > 0
      ? [[isThai ? 'ค่าเช่า (' + chargedDays + ' วัน)' : 'Rental (' + chargedDays + ' days)', dailyRate * chargedDays], [isThai ? 'ค่ารับ-ส่ง' : 'Delivery fee', deliveryFee], [isThai ? 'รวมค่าบริการ' : 'Service subtotal', serviceTotal]]
      : [[isThai ? 'รวมค่าบริการ' : 'Service subtotal', serviceTotal]];
    if (showVat) payments.push([isThai ? 'ภาษีมูลค่าเพิ่ม 7%' : 'VAT 7%', vat]);
    if (showWht) payments.push([isThai ? 'หัก ณ ที่จ่าย 5%' : 'Withholding tax 5%', -wht]);
    payments.push([isThai ? 'เงินมัดจำ (คืนได้)' : 'Refundable deposit', security]);
    payments.push([isThai ? 'หักยอดจองล่วงหน้า' : 'Advance payment', -advance]);
    payments.push([isThai ? 'ยอดชำระวันรับรถ' : 'Due on pickup', balance]);
    payments.forEach(function (row, index) {
      var rowY = detailY + 54 + index * 27, emphasis = index === payments.length - 1;
      ctx.save(); ctx.beginPath(); ctx.rect(x + 14, rowY - 2, mid - x - 28, 25); ctx.clip();
      fitText(row[0], x + 18, rowY, 300, 16, 13, emphasis, emphasis ? '#0b4981' : '#151515');
      fitText(formatSignedMoney(row[1]) + ' ' + (isThai ? 'บาท' : 'THB'), mid - 18, rowY, 185, 16, 13, emphasis, emphasis ? '#0b4981' : '#151515', 'right');
      ctx.restore();
    });
    if (totals.credit > 0) fitText((isThai ? 'ยอดเครดิตคงเหลือ ' : 'Credit balance ') + formatMoney(totals.credit), x + 18, detailY + detailH - 28, mid - x - 36, 14, 12, true, '#8a3b00');
    fitText(isThai ? 'รายละเอียดรถเช่า' : 'Vehicle details', mid + 18, detailY + 16, right - mid - 36, 21, 15, true, '#0b4981');
    fitText(vehicleModelName(data, isThai ? 'th' : 'en'), (mid + right) / 2, detailY + 58, right - mid - 44, 24, 14, true, '#0b4981', 'center');
    var photoX = mid + 42, photoY = detailY + 101, photoW = right - mid - 84, photoH = 195;
    clippedContain(carPhoto, photoX, photoY, photoW, photoH);
    var termsY = 1151, noteOffset = data.booking_note ? 62 : 0; if (data.booking_note) { text(isThai ? 'คำขอพิเศษ:' : 'Special request:', x, termsY, 19, true, '#0b4981'); wrap(data.booking_note, x + 155, termsY, w - 155, 17, false, '#111', 21, 2); } termsY += noteOffset; text(isThai ? 'เอกสารจำเป็นที่ต้องใช้สำหรับเช่ารถ' : 'Documents required for rental', x, termsY, 19, true, '#0b4981'); wrap(isThai ? '1. บัตรประชาชน / Passport (กรณีต่างชาติ)  2. ใบขับขี่ / International Driving Permit ได้รับอนุญาตมากกว่า 1 ปี และไม่หมดอายุ  3. ตั๋วเครื่องบินหรือบัตรโดยสารที่ใช้ในการเดินทางมายังจุดหมายปลายทาง' : '1. ID card or passport  2. Valid driving licence or International Driving Permit  3. Flight ticket or travel document', x, termsY + 28, w, 15, false, '#111', 20, 3); text(isThai ? 'นโยบายค่ามัดจำและการคืนเงินมัดจำ' : 'Security deposit policy', x, termsY + 92, 19, true, '#0b4981'); wrap(isThai ? 'ค่ามัดจำ รถเก๋ง 2,000 บาท รถ SUV 3,000 บาท ชำระในวันรับรถ และจะได้รับคืนในวันคืนรถกรณีที่รถไม่ได้รับความเสียหาย' : 'Sedan deposit 2,000 THB; SUV 3,000 THB. Paid on pickup and returned on the return date if the vehicle has no damage.', x, termsY + 120, w, 15, false, '#111', 20, 3); text(isThai ? 'ความคุ้มครองของประกันภัย' : 'Insurance coverage', x, termsY + 180, 19, true, '#0b4981'); wrap(isThai ? 'รถทุกคันทำประกันภัยชั้น 1 เชิงพาณิชย์ กรณีรถเกิดอุบัติเหตุ จะมีค่าความเสียหายส่วนแรกเริ่มต้น 3,000 บาท กรณีรถเกิดความเสียหายหนักอาจถูกเรียกเก็บสูงสุดถึง 50,000 บาท ขึ้นอยู่กับการพิจารณาของผู้ให้บริการ' : 'All vehicles have commercial first-class insurance. The initial excess is 3,000 THB. Serious damage may be charged up to 50,000 THB, subject to the provider\'s assessment.', x, termsY + 208, w, 15, false, '#111', 20, 3); text(isThai ? 'นโยบายการขับขี่และพื้นที่การใช้รถ' : 'Driving area policy', x, termsY + 268, 19, true, '#0b4981'); wrap(isThai ? 'ผู้ให้บริการจำกัดพื้นที่ในการใช้งาน หากใช้งานนอกพื้นที่ที่กำหนด อาจถูกเรียกเก็บค่าปรับตามอัตราที่ผู้ให้บริการกำหนด' : 'Use outside the permitted area may incur a charge according to the provider\'s policy.', x, termsY + 296, w, 15, false, '#111', 20, 2); line(x, 1665, right, 1665, 1); fitText((isThai ? '☎ เบอร์โทรฉุกเฉิน (MON-SUN 07.00 AM - 08.00 PM) ' : '☎ Emergency (MON-SUN 07.00 AM - 08.00 PM) ') + company.phone, x, 1682, w, 17, 13, true, '#b51e1e');
    return canvas;
  }
  function canvasPdfBlob(canvas) {
    return new Promise(function (resolve, reject) { canvas.toBlob(async function (imageBlob) {
      try {
        if (!imageBlob) throw new Error('สร้างภาพเอกสารไม่สำเร็จ'); var image = new Uint8Array(await imageBlob.arrayBuffer()), encoder = new TextEncoder(), parts = [], offsets = [], size = 0;
        function add(value) { var bytes = typeof value === 'string' ? encoder.encode(value) : value; parts.push(bytes); size += bytes.length; }
        function object(number, body) { offsets[number] = size; add(number + ' 0 obj\n'); add(body); add('\nendobj\n'); }
        add('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n'); object(1, '<< /Type /Catalog /Pages 2 0 R >>'); object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>'); object(3, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /XObject << /Im1 4 0 R >> >> /Contents 5 0 R >>'); offsets[4] = size; add('4 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + canvas.width + ' /Height ' + canvas.height + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + image.length + ' >>\nstream\n'); add(image); add('\nendstream\nendobj\n'); var stream = 'q\n595 0 0 842 0 0 cm\n/Im1 Do\nQ\n'; object(5, '<< /Length ' + encoder.encode(stream).length + ' >>\nstream\n' + stream + 'endstream'); var xref = size; add('xref\n0 6\n0000000000 65535 f \n'); for (var i = 1; i <= 5; i++) add(String(offsets[i]).padStart(10, '0') + ' 00000 n \n'); add('trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF'); resolve(new Blob(parts, { type: 'application/pdf' }));
      } catch (error) { reject(error); }
    }, 'image/jpeg', 0.96); });
  }
  function downloadPdfBlob(blob, filename) {
    var link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = filename; document.body.appendChild(link); link.click(); setTimeout(function () { URL.revokeObjectURL(link.href); link.remove(); }, 1000);
  }
  async function createBookingPdf(data, language) {
    data = documentBookingData(data);
    var missing = missingDocumentFields(data);
    if (missing.length) throw new Error('ยังสร้างร่างใบจองไม่ได้ เพราะข้อมูลยังไม่ครบ: ' + missing.join(', ') + ' — โปรดใช้ “ดูไฟล์จริง (Google Drive)” สำหรับเอกสารต้นฉบับ');
    if (!data.car_image_url && data.car_id) {
      if (!cars.length) { try { await fetchCars(); } catch (e) {} }
      var car = cars.find(function (item) { return String(item.id) === String(data.car_id); });
      if (car && car.image_url) data.car_image_url = car.image_url;
    }
    var canvas = await bookingTemplateCanvas(data, language);
    return { blob: await canvasPdfBlob(canvas), preview: canvas.toDataURL('image/png'), filename: shortFileName('BOOKING-' + data.booking_no + '-' + (language === 'th' ? 'TH' : 'EN')) + '.pdf' };
  }
  function closeBookingPreview() {
    var image = by('bookingPreviewImage'); if (image) image.removeAttribute('src');
    close('bookingPreviewModal');
  }
  async function previewBookingPdf(data, language) {
    var result = await createBookingPdf(addVehicleDetails(data), language), image = by('bookingPreviewImage');
    closeBookingPreview(); image.src = result.preview; by('bookingPreviewDownload').onclick = function () { downloadPdfBlob(result.blob, result.filename); }; by('bookingPreviewModal').hidden = false;
  }
  function renderShell() {
    var style = document.createElement('style');
    style.textContent = '.bookModal{max-width:880px}.bookGrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.bookGrid .wide{grid-column:1/-1}.bookSection{grid-column:1/-1;margin:8px 0 0;padding:9px 0 4px;border-bottom:1px solid var(--line);font-weight:700;color:var(--ink)}.bookEnumHint{display:block;margin-top:3px;font-size:11px;color:var(--mut)}.bookSummary{grid-column:1/-1;border-radius:12px;background:#e8f3fb;padding:11px 13px;color:#0f5f93}.bookSummary b{display:block;font-size:17px;color:var(--ink)}.bookBreakdown{display:block;margin-top:3px;font-size:12px;color:#35586e}.settingsModal{max-width:760px}.settingsGrid{display:grid;grid-template-columns:1fr 1fr;gap:14px}.settingsCard{border:1px solid var(--line);border-radius:12px;padding:13px;background:#fbfdff}.settingsCard h3{margin:0 0 4px;font-size:16px}.settingsAdd{display:grid;grid-template-columns:1fr auto;gap:8px;margin-top:10px}#settingsGraceValueRow{grid-template-columns:1fr auto auto;align-items:center}.settingsList{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}.settingsTag{border-radius:99px;padding:4px 8px;background:#e8f3fb;color:#0f5f93;font-size:12px}.settingsCode{display:grid;gap:4px;color:var(--mut);font-size:13px;margin-top:14px}.carModal{max-width:900px}.carLayout{display:grid;grid-template-columns:minmax(220px,.8fr) minmax(0,1.2fr);gap:12px}.carList{max-height:440px;overflow:auto;display:grid;gap:7px}.carRow{border:1px solid var(--line);background:#fff;border-radius:11px;padding:10px;text-align:left}.carRow.on{border-color:var(--p);box-shadow:0 0 0 2px #d9eefb}.carRow b,.carRow span{display:block}.carRow span{font-size:12px;color:var(--mut)}.carForm{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}.carForm .wide{grid-column:1/-1}.carPhoto{min-height:100px;border:1px dashed var(--line);border-radius:10px;display:grid;place-items:center;overflow:hidden;background:#fbfdff;color:var(--mut);font-size:12px}.carPhoto img{display:block;width:100%;max-height:210px;object-fit:cover}.carStatus{font-size:12px;color:var(--mut)}.bookingPdfPaper{position:fixed;left:-10000px;top:0;width:794px;min-height:1123px;box-sizing:border-box;padding:55px 58px;background:#fff;color:#142b40;font-family:Arial,"Noto Sans Thai",sans-serif}.bookingPdfPaper header{display:flex;justify-content:space-between;gap:24px;border-bottom:3px solid #1479b7;padding-bottom:18px}.bookingPdfPaper .brand{font-size:28px;font-weight:800;letter-spacing:1px;color:#0870ad}.bookingPdfPaper .subbrand{margin-top:4px;color:#537084;font-size:13px}.bookingPdfPaper .documentTitle{text-align:right}.bookingPdfPaper h1{margin:0;font-size:21px;color:#0b405f}.bookingPdfPaper .documentTitle p{margin:8px 0 0;font-size:13px}.bookingPdfPaper h2{font-size:13px;letter-spacing:.3px;text-transform:uppercase;margin:0 0 10px;color:#126d9f}.bookingPdfGrid{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin:24px 0}.bookingPdfGrid>div,.bookingPdfCharges,.bookingPdfNote{border:1px solid #c6ddea;border-radius:8px;padding:14px}.bookingPdfPaper dl{display:grid;grid-template-columns:110px 1fr;gap:7px;margin:0;font-size:12px}.bookingPdfPaper dt{color:#5b7384}.bookingPdfPaper dd{margin:0;font-weight:600;overflow-wrap:anywhere}.bookingPdfTrip{display:grid;grid-template-columns:1fr 1fr;background:#e9f5fb;border-radius:8px;overflow:hidden}.bookingPdfTrip>div{padding:15px}.bookingPdfTrip>div+div{border-left:1px solid #bad8e8}.bookingPdfTrip span,.bookingPdfTrip small{display:block;font-size:12px;color:#547286}.bookingPdfTrip b{display:block;margin:7px 0;font-size:15px}.bookingPdfCharges{margin-top:20px}.chargeRows>div{display:flex;justify-content:space-between;gap:15px;padding:7px 0;border-bottom:1px solid #e4edf2;font-size:13px}.chargeRows .grand{border-bottom:0;color:#063e5c;font-size:16px;font-weight:800}.bookingPdfNote{margin-top:20px;min-height:56px}.bookingPdfNote p{margin:0;white-space:pre-wrap;font-size:12px;line-height:1.55}.bookingPdfPaper footer{margin-top:70px;font-size:12px;text-align:center;color:#547286}.bookingPdfPaper .signLine{width:220px;border-top:1px solid #6f8695;margin:42px auto 7px}@media(max-width:640px){.bookGrid,.carForm,.settingsGrid{grid-template-columns:1fr}.carLayout{grid-template-columns:1fr}.bookGrid .wide,.carForm .wide{grid-column:auto}.settingsAdd{grid-template-columns:1fr}}';
    document.head.appendChild(style);
    var previewStyle = document.createElement('style'); previewStyle.textContent = '.bookingPreviewModal{max-width:min(1100px,96vw);height:min(92vh,920px);display:flex;flex-direction:column}.bookingPreviewHint{margin:0 0 10px;color:var(--mut);font-size:13px}.bookingPreviewBody{width:100%;flex:1;min-height:0;overflow:auto;border:1px solid var(--line);border-radius:10px;background:#eef3f7;padding:14px}.bookingPreviewImage{width:min(100%,794px);height:auto;display:block;margin:0 auto;background:#fff;box-shadow:0 2px 10px rgba(20,41,61,.16)}'; document.head.appendChild(previewStyle);
    document.body.insertAdjacentHTML('beforeend', [
      '<div class="modalBg" id="bookingModal" hidden><form class="modal bookModal" id="bookingForm" novalidate>',
      '<div class="modalHead"><h2>ออกใบจอง</h2><button class="btn" id="bookingClose" type="button">ปิด</button></div>',
      '<p class="muted">รูปแบบข้อมูลเดียวกับ AppSheet — ระบบตรวจรถและช่วงวัน/เวลาซ้อนก่อนบันทึก</p><div class="bookGrid">',
      '<div class="bookSection">ข้อมูลลูกค้า 👤</div>',
      '<label>ช่องทางการจอง<select class="ctl" name="booking_channel" id="bookingChannel" required></select><span class="bookEnumHint">จัดการรายการได้จากเมนู “ตั้งค่าข้อมูล”</span></label>',
      '<label>ชื่อลูกค้า<input class="ctl" name="customer_name" required></label>',
      '<label>เบอร์โทร<input class="ctl" name="customer_phone" inputmode="tel" required></label>',
      '<label>อีเมล (ถ้ามี)<input class="ctl" name="customer_email" type="email"></label>',
      '<div class="bookSection">สรุปยอดเงิน 💰</div>',
      '<label>ราคาต่อวัน (บาท)<input class="ctl" name="daily_rate" type="number" min="0.01" step="0.01" placeholder="กรอกราคาที่ตกลงกับลูกค้า" required><span class="bookEnumHint">กำหนดราคาแยกตามใบจอง ไม่ดึงราคามาตรฐานของรถมาใส่</span></label>',
      '<label>ยอดโอนจอง<input class="ctl" name="booking_deposit" type="number" min="0" step="0.01" value="0" required></label>',
      '<label>เงินมัดจำ (บาท)<input class="ctl" name="security_deposit" type="number" min="0" step="0.01" value="0" required></label>',
      '<label>ค่ารับ-ส่ง<input class="ctl" name="delivery_fee" type="number" min="0" step="0.01" value="0" required></label>',
      '<label class="wide">หมายเหตุ<textarea class="ctl" name="booking_note" rows="2"></textarea></label>',
      '<label class="wide"><input name="wants_tax_invoice" id="bookingTaxInvoice" type="checkbox"> ต้องการใบกำกับภาษี</label>',
      '<label class="wide" id="bookingTaxCompanyRow" hidden>ชื่อบริษัทสำหรับใบกำกับภาษี<input class="ctl" name="tax_company_name" maxlength="500"></label>',
      '<label class="wide"><input name="withhold_tax_5" type="checkbox"> หักภาษี ณ ที่จ่าย 5% <span class="bookEnumHint">คิดจากค่าบริการก่อน VAT ไม่รวมเงินมัดจำ</span></label>',
      '<label>ภาษาใบจอง<select class="ctl" name="document_language"><option value="en">English</option><option value="th">ภาษาไทย</option></select><span class="bookEnumHint">บันทึกแล้วจะแสดงตัวอย่างก่อน ไม่ดาวน์โหลดอัตโนมัติ</span></label>',
      '<div class="bookSection">ข้อมูลการเดินทาง 🚗</div>',
      '<label class="wide">รถคันจริง<select class="ctl" name="car_id" id="bookingCar" required><option value="">กำลังโหลดข้อมูลรถ…</option></select></label>',
      '<label>วันส่งรถ<input class="ctl" name="pickup_date" type="date" required></label>',
      '<label>เวลาส่งรถ<input class="ctl" name="pickup_time" type="time" required></label>',
      '<label>วันคืนรถ<input class="ctl" name="return_date" type="date" required></label>',
      '<label>เวลาคืนรถ<input class="ctl" name="return_time" type="time" required></label>',
      '<label>สถานที่ส่ง<select class="ctl" name="pickup_location" id="bookingPickupLocation" required></select><span class="bookEnumHint">จัดการรายการได้จากเมนู “ตั้งค่าข้อมูล”</span></label>',
      '<label>สถานที่คืน<select class="ctl" name="return_location" id="bookingReturnLocation" required></select><span class="bookEnumHint">จัดการรายการได้จากเมนู “ตั้งค่าข้อมูล”</span></label>',
      '<div class="bookSummary"><span id="bookingDuration">ระยะเวลาเช่า: เลือกวันและเวลาเพื่อคำนวณ</span><b id="bookingTotal">ยอดค่าเช่ารวมภาษี 0.00 บาท</b><span id="bookingCharge" class="bookBreakdown"></span><span id="bookingPaymentSummary" class="bookBreakdown"></span>'+
      '<details id="bookingConflict" hidden><summary><span id="bookingRiskTitle"></span></summary><div id="bookingRiskDetail"></div></details></div>',
      '<label class="wide">รหัสผู้ดูแล<input class="ctl" name="edit_token" type="password" autocomplete="current-password" required></label>',
      '</div><div class="muted" id="bookingErr" role="alert"></div><div class="modalFoot"><button class="btn" id="bookingCancel" type="button">ยกเลิก</button><button class="btn save" id="bookingSave" type="submit">บันทึกใบจอง</button></div></form></div>',
      '<div class="modalBg" id="bookingPreviewModal" hidden><section class="modal bookingPreviewModal" aria-labelledby="bookingPreviewTitle"><div class="modalHead"><h2 id="bookingPreviewTitle">ดูร่างใบจองจากข้อมูลระบบ</h2><button class="btn" id="bookingPreviewClose" type="button">ปิด</button></div><p class="bookingPreviewHint">นี่คือร่างจากข้อมูลที่บันทึกในระบบ ไม่ใช่ไฟล์ต้นฉบับจาก Google Drive ตรวจข้อมูลก่อน แล้วค่อยดาวน์โหลดเมื่อจำเป็น</p><div class="bookingPreviewBody"><img class="bookingPreviewImage" id="bookingPreviewImage" alt="ตัวอย่างใบจอง"></div><div class="modalFoot"><button class="btn" id="bookingPreviewCancel" type="button">ปิด</button><button class="btn save" id="bookingPreviewDownload" type="button">ดาวน์โหลด PDF</button></div></section></div>',
      '<div class="modalBg" id="carsModal" hidden><section class="modal carModal" role="dialog" aria-modal="true" aria-labelledby="fleetTitle">',
      '<div class="modalHead"><h2 id="fleetTitle">ข้อมูลรถ</h2><button class="btn save" id="carsNew" type="button">＋ เพิ่มรถ</button><button class="btn" id="carsClose" type="button">ปิด</button></div>',
      '<section id="avPane" hidden><div class="avDates"><label>วันรับรถ<input id="av_pickup_date" class="ctl" type="date"></label><label>เวลารับ<input id="av_pickup_time" class="ctl" type="time"></label><label>วันคืนรถ<input id="av_return_date" class="ctl" type="date"></label><label>เวลาคืน<input id="av_return_time" class="ctl" type="time"></label></div>',
      '<div class="avBar"><label>เผื่อล้างรถ <select id="avGap"><option value="0">ไม่เผื่อ</option><option value="30">30 นาที</option><option value="60">1 ชม.</option><option value="120">2 ชม.</option></select></label><label><input id="avOnly" type="checkbox"> รุ่นที่ว่าง</label><button type="button" id="avRefresh">รีเฟรช</button></div>',
      '<div class="avHelp">แตะทะเบียนเพื่อออกใบจอง <span id="avClock"></span></div><div id="avResults" aria-live="polite"></div></section>',
      '<div id="fleetBrowse"><button id="checkAvailability" type="button">เช็กรถว่าง <span>เลือกวันรับ–คืน ›</span></button><div id="fleetCounts"></div><div class="fleetTools"><input type="search" class="ctl" id="fleetQuery" placeholder="ค้นหาทะเบียน รหัส รุ่น สี หรือปี" aria-label="ค้นหารถ"><select class="ctl" id="fleetGroup" aria-label="แบ่งกลุ่มรถ"><option value="model">แยกตามรุ่น</option><option value="brand">แยกตามยี่ห้อ</option><option value="status">แยกตามสถานะ</option><option value="year">แยกตามปีรถ</option><option value="color">แยกตามสี</option></select></div>',
      '<div class="fleetMeta"><span id="fleetResult" aria-live="polite"></span><button type="button" id="fleetFold">พับทั้งหมด</button></div><div id="carsList"></div></div>',
      '<form id="carsForm" hidden><div class="carForm"><h3 class="wide">ข้อมูลหลัก</h3><datalist id="carModels"></datalist>',
      '<label>รหัสเรียกรถ *<input class="ctl" name="car_ref" required placeholder="เช่น ป้ายแดงไลออน"></label><label>รุ่นรถ *<input list="carModels" class="ctl" name="model" required placeholder="เช่น Yaris Ativ 2025"></label>',
      '<label>ทะเบียน<input class="ctl" name="license_plate"></label><label>สี<input class="ctl" name="color"></label>',
      '<label>ปีรถ<input class="ctl" name="model_year" type="number" min="1900" max="2200"></label><label>สถานะ<select class="ctl" name="status"><option>ว่าง</option><option>จองแล้ว</option><option>กำลังใช้งาน</option><option>ซ่อม</option><option>งดใช้งาน</option></select></label>',
      '<h3 class="wide">ค่าเช่าและมัดจำ</h3><label>ราคาอ้างอิง (บาท/วัน)<input class="ctl" name="default_daily_rate" type="number" min="0" step="0.01" value="0"><span class="bookEnumHint">ใช้ดูประกอบเท่านั้น ราคาจริงกำหนดในแต่ละใบจอง</span></label><label>มัดจำเริ่มต้น (บาท)<input class="ctl" name="default_security_deposit" type="number" min="0" step="0.01" value="0"></label>',
      '<h3 class="wide">รูปภาพและหมายเหตุ</h3><label class="wide">อัปโหลดรูปภาพรถ<input class="ctl" name="image_file" id="carImageFile" type="file" accept="image/jpeg,image/png,image/webp"><span class="bookEnumHint">รองรับ JPG, PNG, WebP ขนาดไม่เกิน 5 MB</span></label><div class="carPhoto wide" id="carImagePreview">ยังไม่มีรูปภาพรถ</div><label class="wide">หรือลิงก์รูปภาพรถ<input class="ctl" name="image_url" type="url" placeholder="https://..."></label><label class="wide">หมายเหตุ<textarea class="ctl" name="note" rows="2"></textarea></label>',
      '<label class="wide"><input name="active" type="checkbox" checked> เปิดให้เลือกออกใบจอง</label><label class="wide">รหัสผู้ดูแล<input class="ctl" name="edit_token" type="password" autocomplete="current-password" required></label>',
      '</div><div class="muted" id="carsErr" role="alert"></div><div class="modalFoot"><button class="btn" id="carsCancel" type="button">ยกเลิก</button><button class="btn save" id="carsSave" type="submit">บันทึกข้อมูลรถ</button></div></form></section></div>',
      '<div class="modalBg" id="settingsModal" hidden><form class="modal settingsModal" id="settingsForm"><div class="modalHead"><h2>ตั้งค่าข้อมูล</h2><button class="btn" id="settingsClose" type="button">ปิด</button></div><p class="muted">จัดการตัวเลือกในใบจองและเวลาผ่อนผันคืนรถ</p><div class="settingsGrid"><section class="settingsCard"><h3>ช่องทางการจอง</h3><div class="muted">เช่น LINE OA, Facebook, Partner</div><div class="settingsAdd"><input class="ctl" id="settingsChannelValue" placeholder="เพิ่มช่องทางการจอง"><button class="btn save" id="settingsChannelAdd" type="button">เพิ่ม</button></div><div class="settingsList" id="settingsChannels"></div></section><section class="settingsCard"><h3>สถานที่รับ / ส่งรถ</h3><div class="muted">เช่น สนามบินกระบี่, ท่าเรือ, โรงแรม</div><div class="settingsAdd"><input class="ctl" id="settingsLocationValue" placeholder="เพิ่มสถานที่"><button class="btn save" id="settingsLocationAdd" type="button">เพิ่ม</button></div><div class="settingsList" id="settingsLocations"></div></section><section class="settingsCard"><h3>เวลาคืนรถผ่อนผันฟรี</h3><div class="muted">เวลาที่เกินจากรอบวันเช่าแล้วไม่คิดเพิ่ม ตั้งค่าได้ 0–24 ชั่วโมง</div><div class="settingsAdd" id="settingsGraceValueRow"><input class="ctl" id="settingsLateFreeHours" type="number" min="0" max="24" step="0.0166667" inputmode="decimal" aria-label="จำนวนชั่วโมงผ่อนผันฟรี"><span>ชั่วโมง</span><button class="btn save" id="settingsGraceSave" type="button">บันทึก</button></div><div class="bookEnumHint">ใส่เป็นชั่วโมง เช่น 1 = ฟรี 1 ชั่วโมง, 0 = ปิดเวลาฟรี (ละเอียดได้ถึง 1 นาที)</div></section></div><label class="settingsCode">รหัสผู้ดูแล<input class="ctl" name="edit_token" type="password" autocomplete="current-password" required></label><div class="muted" id="settingsErr" role="alert"></div><div class="modalFoot"><button class="btn" id="settingsCancel" type="button">ปิด</button></div></form></div>'
    ].join(''));
  }
  async function fetchCars() {
    var response = await fetch('/api/cars', { headers: { 'X-Booking-Edit-Token': token() } }); if (!response.ok) throw Object.assign(new Error('โหลดข้อมูลรถไม่สำเร็จ'), { status: response.status });
    cars = await response.json(); return cars;
  }
  function carName(car) { return [car.model, car.car_ref, car.license_plate].filter(Boolean).join(' · '); }
  var fleetStatus = '', fleetFolded = false;
  function fleetKey(value) {
    return String(value || '').trim().toLowerCase().replace(/[\s_-]+/g, '');
  }
  function carState(car) {
    return !car.active ? 'ปิดรับจอง' : car.status || 'ไม่ระบุ';
  }
  function groupName(car, mode) {
    var model = String(car.model || '').trim().replace(/\s+/g, ' ');
    if (mode === 'status') return carState(car);
    if (mode === 'year') return car.model_year ? 'ปี ' + car.model_year : 'ไม่ระบุปี';
    if (mode === 'color') return String(car.color || '').trim() || 'ไม่ระบุสี';
    if (mode === 'brand') {
      if (/^yaris\b/i.test(model)) return 'Toyota';
      return model.split(' ')[0] || 'ไม่ระบุยี่ห้อ';
    }
    return model || 'ไม่ระบุรุ่น';
  }
  function fleetSummary(rows, query, status, mode) {
    var groups = new Map(), counts = new Map(), found = 0, term = fleetKey(query);
    rows.forEach(function (car) {
      var state = carState(car);
      counts.set(state, (counts.get(state) || 0) + 1);
      if (status && status !== state) return;
      if (term && ![car.car_ref, car.model, car.license_plate, car.color, car.model_year, groupName(car,'brand')].some(v => fleetKey(v).includes(term))) return;
      var label = groupName(car, mode), key = label.toLowerCase();
      if (!groups.has(key)) groups.set(key, { label: label, rows: [] });
      groups.get(key).rows.push(car);
      found++;
    });
    return { counts, found, groups: Array.from(groups.values()).sort((a,b) => a.label.localeCompare(b.label,'th',{numeric:true})) };
  }
  function renderCars() {
    var list = by('carsList'), mode = by('fleetGroup').value;
    var result = fleetSummary(cars, by('fleetQuery').value, fleetStatus, mode);
    var counts = [['', cars.length], ...result.counts];
    by('fleetCounts').innerHTML = counts.map(([status,n]) =>
      '<button type="button" data-state="' + esc(status) + '" aria-pressed="' + (status === fleetStatus) + '">' + esc(status || 'ทั้งหมด') + ' <b>' + n + '</b></button>').join('');
    by('fleetResult').textContent = 'พบ ' + result.found + ' จาก ' + cars.length + ' คัน · ' + result.groups.length + ' กลุ่ม';
    by('fleetFold').hidden = !result.found;
    by('fleetFold').textContent = fleetFolded ? 'เปิดทั้งหมด' : 'พับทั้งหมด';
    list.innerHTML = result.groups.map(function (group) {
      return '<details ' + (fleetFolded ? '' : 'open') + '><summary>' + esc(group.label) + ' <b>' + group.rows.length + ' คัน</b></summary>' +
        group.rows.map(function (car) {
          var state = carState(car), extra = [car.color, car.model_year].filter(Boolean);
          if (car.license_plate && car.car_ref !== car.license_plate) extra.unshift(car.car_ref);
          if (mode !== 'model') extra.unshift(car.model);
          if (car.default_daily_rate > 0) extra.push(Number(car.default_daily_rate).toLocaleString('th-TH') + ' ฿/วัน');
          return '<button type="button" class="fleetRow" data-car-id="' + esc(car.id) + '"><span><strong>' +
            esc(car.license_plate || car.car_ref || car.model) + '</strong><small>' + esc(extra.filter(Boolean).join(' · ')) +
            '</small></span><span class="fleetBadge" data-state="' + esc(state) + '">' + esc(state) + '</span><span class="fleetArrow" aria-hidden="true">›</span></button>';
        }).join('') + '</details>';
    }).join('') || (cars.length ? '<p>ไม่พบรถที่ตรงกัน <button class="btn" id="clearFleet" type="button">ล้างตัวกรอง</button></p>' : '<p>ยังไม่มีรถ กด “＋ เพิ่มรถ” เพื่อเริ่มต้น</p>');
  }
  function showFleetForm(edit) {
    by('fleetBrowse').hidden = edit;
    by('carsForm').hidden = !edit;
    by('carsNew').hidden = edit;
    by('fleetTitle').textContent = edit ? (editingCarId ? 'แก้ไขรถ' : 'เพิ่มรถใหม่') : 'ข้อมูลรถ · ' + cars.length + ' คัน';
    by('carsClose').textContent = edit ? 'กลับรายการ' : 'ปิด';
    if (edit) {
      by('carModels').innerHTML = [...new Set(cars.map(c => c.model).filter(Boolean))].map(m => '<option value="' + esc(m) + '"></option>').join('');
      by('carsForm').scrollTop = 0;
      by('carsForm').elements.car_ref.focus();
    } else renderCars();
  }
  function carOptions() {
    var select = by('bookingCar'), selected = select.value;
    select.innerHTML = '<option value="">เลือกรถคันจริง</option>' + cars.filter(function (car) { return car.active && !['ซ่อม', 'งดใช้งาน'].includes(car.status); }).map(function (car) { return '<option value="' + esc(car.id) + '">' + esc(carName(car)) + ' · ' + esc(car.status) + '</option>'; }).join('');
    select.value = selected;
  }
  async function fetchBookingOptions() {
    var response = await fetch('/api/booking-options'); if (!response.ok) throw new Error('options');
    var rows = await response.json(); bookingOptions = { channels: [], locations: [] };
    rows.forEach(function (row) { if (row.option_type === 'channel') bookingOptions.channels.push(row.label); if (row.option_type === 'location') bookingOptions.locations.push(row.label); });
    renderEnumOptions(); return rows;
  }
  function enumValues(name) { return Array.from(new Set(enumDefaults[name].concat(bookingOptions[name] || []).map(function (value) { return String(value || '').trim(); }).filter(Boolean))); }
  function setSelectOptions(id, values, selected, placeholder) {
    var select = by(id); if (!select) return;
    select.innerHTML = (placeholder ? '<option value="">' + esc(placeholder) + '</option>' : '') + values.map(function (value) { return '<option value="' + esc(value) + '">' + esc(value) + '</option>'; }).join('');
    select.value = values.includes(selected) ? selected : (values[0] || '');
  }
  function renderEnumOptions() {
    var channel = by('bookingChannel'), pickup = by('bookingPickupLocation'), returning = by('bookingReturnLocation');
    setSelectOptions('bookingChannel', enumValues('channels'), channel ? channel.value : 'Direct / Dashboard', 'เลือกช่องทางการจอง');
    setSelectOptions('bookingPickupLocation', enumValues('locations'), pickup ? pickup.value : 'สนามบินสุราษฎร์ธานี', 'เลือกสถานที่ส่งรถ');
    setSelectOptions('bookingReturnLocation', enumValues('locations'), returning ? returning.value : 'สนามบินสุราษฎร์ธานี', 'เลือกสถานที่คืนรถ');
    if (by('settingsChannels')) by('settingsChannels').innerHTML = enumValues('channels').map(function (value) { return '<span class="settingsTag">' + esc(value) + '</span>'; }).join('');
    if (by('settingsLocations')) by('settingsLocations').innerHTML = enumValues('locations').map(function (value) { return '<span class="settingsTag">' + esc(value) + '</span>'; }).join('');
  }
  async function addBookingOption(optionType) {
    var form = by('settingsForm'), input = by(optionType === 'channel' ? 'settingsChannelValue' : 'settingsLocationValue'), label = input.value.trim(), tokenValue = form.elements.edit_token.value.trim(), button = by(optionType === 'channel' ? 'settingsChannelAdd' : 'settingsLocationAdd');
    if (!label) { by('settingsErr').textContent = 'กรอกชื่อรายการที่ต้องการเพิ่ม'; return; }
    if (!tokenValue) { by('settingsErr').textContent = 'กรอกรหัสผู้ดูแลก่อนเพิ่มรายการ'; return; }
    button.disabled = true; by('settingsErr').textContent = '';
    try {
      var response = await fetch('/api/booking-options', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Booking-Edit-Token': tokenValue }, body: JSON.stringify({ option_type: optionType, label: label }) });
      var result = await response.json(); if (!response.ok) throw Object.assign(new Error(result.error || 'เพิ่มรายการไม่สำเร็จ'), { status: response.status });
      var key = optionType === 'channel' ? 'channels' : 'locations'; bookingOptions[key] = Array.from(new Set((bookingOptions[key] || []).concat(result.label || label))); renderEnumOptions(); input.value = '';
      try { sessionStorage.setItem('rd_edit_token', tokenValue); } catch (e) {}
      by('settingsErr').textContent = 'เพิ่มรายการแล้ว และเลือกใช้ในใบจองได้ทันที';
    } catch (error) { by('settingsErr').textContent = error.status === 403 ? 'รหัสผู้ดูแลไม่ถูกต้อง' : (error.message || 'เพิ่มรายการไม่สำเร็จ'); } finally { button.disabled = false; }
  }
  async function fetchRentalSettings() {
    var response = await fetch('/api/rental-settings', { headers: { 'X-Booking-Edit-Token': token() } });
    var result = await response.json(); if (!response.ok) throw new Error(result.error || 'โหลดเวลาผ่อนผันไม่สำเร็จ');
    bookingSettings.late_free_minutes = Number(result.late_free_minutes) || 0; return bookingSettings;
  }
  async function saveRentalGrace() {
    var input = by('settingsLateFreeHours'), hours = Number(input.value), button = by('settingsGraceSave'), tokenValue = by('settingsForm').elements.edit_token.value.trim();
    if (!Number.isFinite(hours) || hours < 0 || hours > 24 || Math.abs(Math.round(hours * 60) - hours * 60) > 0.000001) { by('settingsErr').textContent = 'ระบุเวลา 0–24 ชั่วโมง โดยละเอียดได้ถึง 1 นาที'; return; }
    button.disabled = true; by('settingsErr').textContent = '';
    try {
      var response = await fetch('/api/rental-settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json', 'X-Booking-Edit-Token': tokenValue }, body: JSON.stringify({ late_free_hours: hours }) });
      var result = await response.json(); if (!response.ok) throw Object.assign(new Error(result.error || 'บันทึกเวลาไม่สำเร็จ'), { status: response.status });
      bookingSettings.late_free_minutes = result.late_free_minutes; input.value = (result.late_free_minutes / 60).toString();
      try { sessionStorage.setItem('rd_edit_token', tokenValue); } catch (e) {}
      by('settingsErr').textContent = 'บันทึกแล้ว ใบจองใหม่จะใช้เวลาฟรี ' + (result.late_free_minutes / 60) + ' ชั่วโมง';
    } catch (error) { by('settingsErr').textContent = error.status === 403 ? 'รหัสผู้ดูแลไม่ถูกต้อง' : (error.message || 'บันทึกเวลาไม่สำเร็จ'); } finally { button.disabled = false; }
  }
  const avFields = ['pickup_date','pickup_time','return_date','return_time'];
  let lastBookings = null, avVersion = 0;
  function chosenDates() {
    return Object.fromEntries(avFields.map(name => [name, by('av_'+name).value]));
  }
  function gapMinutes() { return Number(by('avGap').value); }
  function scheduleText(entry) {
    const r = entry.row;
    const day = date => date.split('-').reverse().join('/');
    return [r.booking_no || r.customer_name || 'ไม่ระบุเลขจอง', day(r._p), r._pt || 'ไม่ระบุเวลา', '→', day(r._r), r._rt || 'ไม่ระบุเวลา'].join(' ');
  }
  function renderAvailability() {
    if (!lastBookings) return;
    const panel = by('avResults');
    const report = FleetAvailability.summarize(cars,lastBookings,chosenDates(),gapMinutes());
    if (!report) {
      panel.innerHTML = '<p role="alert">เลือกวันและเวลาให้ครบ โดยคืนรถหลังเวลารับรถ</p>'; return;
    }
    const groups = report.groups.filter(g=>!by('avOnly').checked || g.available>0);
    const unresolved = report.unknown.length + report.undated.length;
    const pending = report.groups.reduce((n,g)=>n+g.pending.length,report.unknown.length);
    panel.innerHTML = '<div class="avTotal"><strong>รับเพิ่มได้ประมาณ ' + report.available + ' / ' + cars.length + ' คัน</strong><span>รอจัดรถ ' + pending + ' งาน</span></div>' +
      (report.reserve ? '<div class="avWarn">ว่างตามรุ่น '+report.modelFree+' คัน · ต้องหารถทดแทนพร้อมกันสูงสุด '+report.reserve+' คัน (หักจากยอดรวมแล้ว ยังไม่ระบุทะเบียน)' +
        report.groups.filter(g=>g.shortage).map(g=>'<p>'+esc(g.name)+' · ขาดสูงสุด '+g.shortage+' คัน</p>').join('')+
        report.groups.flatMap(g=>g.cars).filter(i=>i.shortage).map(i=>'<p>'+esc(i.car.model+' '+(i.car.license_plate || i.car.car_ref || ''))+' · '+(i.blocked?'รถไม่พร้อม':'จองซ้อน')+' ต้องจัดเพิ่มสูงสุด '+i.shortage+' คัน</p>').join('')+'</div>' : '') +
      (report.repeats.length ? '<p>นับไฟล์และคิวเดียวกันครั้งเดียว · ตัดซ้ำ '+report.repeats.length+' รายการ</p>' : '') +
      (report.merged?.length ? '<details class="avWarn"><summary>LINE + AppSheet · นับครั้งเดียว '+report.merged.length+' คู่</summary>'+
        report.merged.map(pair=>'<p>LINE '+esc(pair[0])+' · AppSheet '+esc(pair[1])+'</p>').join('')+'</details>' : '') +
      (report.merged?.some(pair=>pair.linkedPdf) ? '<p class="avWarn">ใบจองอ้างอิงไฟล์เดียวกัน · รับ 13:00 น. โปรดยืนยันรุ่นรถและจุดคืน เพราะเอกสารสองฉบับระบุไม่ตรงกัน</p>' : '') +
      report.verify.map(pair=>'<p class="avWarn">ชื่อ รุ่น และเวลาตรงกัน แต่เลขจองต่างกัน · ยังนับแยก '+esc(pair.join(' / '))+'</p>').join('') +
      (unresolved ? '<details class="avWarn"><summary>รอยืนยันรุ่น '+report.unknown.length+' งาน (กันยอดแล้ว) · วันที่ไม่ครบ ยังไม่นับ '+report.undated.length+' งาน</summary>' +
        report.unknown.map(e=>'<p>'+esc(e.row.car || 'ไม่ทราบรุ่น')+' · '+esc(scheduleText(e))+'</p>').join('') +
        (report.undated.length ? '<p>วันที่ไม่ครบ ' + report.undated.length + ' รายการ · ' + report.undated.map(r=>esc(r.booking_no || r.car || r.file_name || 'ไม่ระบุ')).join(', ')+'</p>' : '') +
        '</details>' : '') +
      (groups.map(g=>{
        const busy = g.busy ? ' · ติดคิว '+g.busy : '';
        const off = g.off ? ' · ไม่พร้อม '+g.off : '';
        const wait = g.pending.length ? ' · รอจัดรถพร้อมกันสูงสุด '+g.demand : '';
        return '<details class="avModel" open><summary><span>'+esc(g.name)+'<small>ทั้งหมด '+g.cars.length+busy+off+wait+'</small></span><b>'+(report.reserve?'ก่อนจัดทดแทน ':'ว่าง ')+g.available+' คัน</b></summary>' +
          (g.pending.length ? '<div class="avWarn">หักยอดรอจัดรถแล้ว · ทะเบียนที่ยังไม่มีคิวเป็นตัวเลือกแทนกันได้' +
            g.pending.map(e=>'<p>'+esc(scheduleText(e))+'</p>').join('')+'</div>' : '') +
          g.cars.map(item=>{
            const car=item.car;
            const label=item.state==='ว่าง' && g.pending.length ? 'ยังไม่ผูกคิว' : item.state;
            return '<button class="avCar" type="button" data-choose="'+esc(car.id)+'" '+(item.blocked?'disabled':'')+'><span><strong>'+
              esc(car.license_plate || car.car_ref || car.model)+'</strong><small>'+esc([!car.license_plate?'ยังไม่มีทะเบียน':car.car_ref,car.color,car.model_year].filter(Boolean).join(' · '))+'</small>'+
              item.conflicts.map(e=>'<small>'+esc(scheduleText(e))+'</small>').join('')+'</span><b class="'+(item.state==='ว่าง' && g.available?'avFree':'avBusy')+'">'+esc(label)+(item.blocked?'':' ›')+'</b></button>';
          }).join('')+'</details>';
      }).join('') || '<p>ไม่พบรุ่นที่ตรงเงื่อนไข</p>');
  }
  async function refreshAvailability() {
    const version = ++avVersion;
    by('avRefresh').disabled = true;
    try {
      const [, bookings] = await Promise.all([fetchCars(),window.fetchRows()]);
      const prepared = await FleetAvailability.prepare(bookings.map(window.prep));
      if (version !== avVersion || by('avPane').hidden) return;
      lastBookings = prepared;
      const box = by('avResults');
      const collapsed = [...box.querySelectorAll('.avModel:not([open])')].map(el=>el.querySelector('summary span').firstChild.textContent);
      const scroll = box.scrollTop;
      renderAvailability();
      for (const el of box.querySelectorAll('.avModel')) if (collapsed.includes(el.querySelector('summary span').firstChild.textContent)) el.open=false;
      box.scrollTop = scroll;
      by('avClock').textContent = 'อัปเดต '+localNow().slice(11)+' น.';
    } catch (_) {
      if (version !== avVersion) return;
      lastBookings = null;
      by('avClock').textContent = '';
      by('avResults').textContent = 'โหลดรายการจองไม่ได้ กดรีเฟรชเพื่อลองอีกครั้ง';
    } finally { if (version===avVersion) by('avRefresh').disabled = false; }
  }
  function toggleAvailability(open) {
    by('avPane').hidden = !open;
    by('fleetBrowse').hidden = open;
    by('carsNew').hidden = open;
    by('carsClose').textContent = open ? 'กลับรายการ' : 'ปิด';
    by('fleetTitle').textContent = open ? 'เช็กรถว่าง' : 'ข้อมูลรถ · '+cars.length+' คัน';
    if (!open) { avVersion++; renderCars(); return; }
    if (!by('av_pickup_date').value) {
      const now = localNow();
      by('av_pickup_date').value = now.slice(0,10);
      by('av_return_date').value = window.addDays(now.slice(0,10),1);
      by('av_pickup_time').value = by('av_return_time').value = now.slice(11);
    }
    lastBookings=null;
    by('avResults').textContent='กำลังตรวจรายการจอง…';
    refreshAvailability();
  }
  function bookingRisk(data, bookings, beforeSubmit=false) {
    const report = FleetAvailability.summarize(cars,bookings,data,gapMinutes());
    if (!report || !data.car_id) return '';
    for (const group of report.groups) {
      const item = group.cars.find(x=>String(x.car.id)===data.car_id);
      if (!item) continue;
      const notes = item.conflicts.filter(e=>!beforeSubmit || !e.row.car_id || e.label==='เว้นล้างรถ' || e.label==='เวลาไม่ครบ').map(e=>e.label+' · '+scheduleText(e));
      if (item.state==='ตรวจสถานะรถ') notes.push('สถานะรถ: '+item.car.status);
      if (report.reserve) notes.push('ต้องจัดรถทดแทนสูงสุด '+report.reserve+' คัน · ทั้งคลังเหลือประมาณ '+report.available+' คัน');
      if (group.pending.length) notes.push('รอจัดทะเบียน '+group.pending.length+' งาน · รับเพิ่มได้ประมาณ '+group.available+' คัน');
      const detail = notes.join('\n');
      if (beforeSubmit || !detail) return detail;
      const title = item.conflicts.length ? 'รถคันนี้ติดคิว '+item.conflicts.length+' งาน' :
        item.state==='ตรวจสถานะรถ' ? 'ตรวจสถานะรถ' :
        group.pending.length ? 'รอจัดทะเบียน '+group.pending.length+' งาน' : 'มีงานรอรถทดแทน';
      return {title,detail};
    }
    return '';
  }
  function updateBookingWarning(risk) {
    const box = by('bookingConflict'), detail = by('bookingRiskDetail');
    if (!risk || detail.textContent !== risk.detail) box.open = false;
    box.hidden = !risk;
    by('bookingRiskTitle').textContent = risk ? risk.title : '';
    detail.textContent = risk ? risk.detail : '';
  }
  function bookingTimes() {
    var form = by('bookingForm');
    var totals = window.RentalBookingMath.calculate({ pickup_date: form.elements.pickup_date.value, pickup_time: form.elements.pickup_time.value, return_date: form.elements.return_date.value, return_time: form.elements.return_time.value, late_free_minutes: bookingSettings.late_free_minutes, daily_rate: form.elements.daily_rate.value, delivery_fee: form.elements.delivery_fee.value, booking_deposit: form.elements.booking_deposit.value, security_deposit: form.elements.security_deposit.value, wants_tax_invoice: form.elements.wants_tax_invoice.checked, withhold_tax_5: form.elements.withhold_tax_5.checked });
    if (!totals.validDuration) { updateBookingWarning(null); by('bookingDuration').textContent = 'ระยะเวลาเช่า: วันและเวลาคืนรถต้องหลังวันและเวลาส่งรถ'; by('bookingTotal').textContent = 'ยอดค่าเช่ารวมภาษี 0.00 บาท'; by('bookingCharge').textContent = ''; by('bookingPaymentSummary').textContent = ''; form.dataset.serviceTotal = '0'; return; }
    by('bookingDuration').textContent = 'ระยะเวลาเช่า: ' + totals.days + ' วัน ' + totals.hours + ' ชั่วโมง ' + totals.minutes + ' นาที';
    by('bookingTotal').textContent = 'ยอดค่าเช่ารวมภาษี ' + totals.rentalTotal.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' บาท';
    by('bookingCharge').textContent = 'คิดค่าเช่า ' + totals.billableDays + ' วัน (ฟรีช่วงเกินรอบวัน ' + Math.floor(totals.lateFreeMinutes / 60) + ' ชม. ' + (totals.lateFreeMinutes % 60) + ' นาที) × ' + totals.dailyRate.toLocaleString('th-TH') + ' + ค่ารับ-ส่ง ' + totals.deliveryFee.toLocaleString('th-TH') + ' = ค่าบริการ ' + totals.serviceTotal.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (totals.vat ? ' · VAT ' + totals.vat.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '') + (totals.withholding ? ' · หัก ณ ที่จ่าย ' + totals.withholding.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '');
    by('bookingPaymentSummary').textContent = 'มัดจำคืนได้ ' + totals.securityDeposit.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' − ยอดจอง ' + totals.bookingAdvance.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' − หัก ณ ที่จ่าย ' + totals.withholding.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' = ชำระวันรับรถ ' + Math.max(0, totals.amountDue).toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' บาท' + (totals.credit ? ' · เครดิตคงเหลือ ' + totals.credit.toLocaleString('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' บาท' : '');
    form.dataset.serviceTotal = String(totals.serviceTotal);
    updateBookingWarning(lastBookings && bookingRisk(Object.fromEntries(new FormData(form)),lastBookings));
  }
  function resetBooking() {
    var form = by('bookingForm'); form.reset(); by('bookingTaxCompanyRow').hidden = true; var now = localNow(), pickupDate = now.slice(0, 10), nextDay = new Date(pickupDate + 'T12:00:00+07:00'); nextDay.setDate(nextDay.getDate() + 1); form.elements.pickup_date.value = pickupDate; form.elements.pickup_time.value = now.slice(11, 16); form.elements.return_date.value = nextDay.toISOString().slice(0, 10); form.elements.return_time.value = now.slice(11, 16); form.elements.edit_token.value = token(); form.dataset.serviceTotal = '0'; by('bookingErr').textContent = ''; renderEnumOptions(); form.elements.booking_channel.value = enumValues('channels').includes('Direct / Dashboard') ? 'Direct / Dashboard' : form.elements.booking_channel.value; form.elements.pickup_location.value = enumValues('locations').includes('สนามบินสุราษฎร์ธานี') ? 'สนามบินสุราษฎร์ธานี' : form.elements.pickup_location.value; form.elements.return_location.value = form.elements.pickup_location.value; carOptions(); bookingTimes();
  }
  async function openBooking(selection) {
    try {
      await Promise.all([
        fetchCars(),
        fetchBookingOptions().catch(function () {}),
        fetchRentalSettings(),
      ]);
      if (!selection?.dates) {
        lastBookings = Array.isArray(window.rows) ? await FleetAvailability.prepare(window.rows) : null;
        by('avGap').value='0';
      }
      resetBooking();
      if (selection?.dates) {
        const form = by('bookingForm');
        avFields.forEach(name=>{form.elements[name].value=selection.dates[name];});
        by('bookingCar').value=selection.id;
        if (!by('bookingCar').value) { alert('รถคันนี้ไม่พร้อมรับงานแล้ว'); return; }
        by('bookingCar').dispatchEvent(new Event('change'));
        toggleAvailability(false);
        close('carsModal');
      }
      by('bookingModal').hidden = false;
    } catch (e) { alert(e.status === 403 ? 'รหัสผู้ดูแลไม่ถูกต้องหรือหมดสิทธิ์ กรุณาล็อกข้อมูลแล้วกรอกรหัสใหม่' : 'โหลดข้อมูลรถหรือเวลาผ่อนผันไม่สำเร็จ (HTTP ' + (e.status || 'เครือข่าย') + ') กรุณาลองใหม่'); }
  }
  async function openSettings() {
    try { await Promise.all([fetchBookingOptions(), fetchRentalSettings()]); by('settingsForm').reset(); by('settingsForm').elements.edit_token.value = token(); by('settingsLateFreeHours').value = (bookingSettings.late_free_minutes / 60).toString(); by('settingsErr').textContent = ''; by('settingsModal').hidden = false; } catch (e) { alert('โหลดรายการตั้งค่าไม่สำเร็จ ลองรีเฟรชอีกครั้ง'); }
  }
  function showCarImage(url) { by('carImagePreview').innerHTML = url ? '<img src="' + esc(url) + '" alt="รูปภาพรถ">' : 'ยังไม่มีรูปภาพรถ'; }
  function resetCar() { var form = by('carsForm'); form.reset(); editingCarId = ''; form.elements.status.value = 'ว่าง'; form.elements.active.checked = true; form.elements.edit_token.value = token(); by('carsErr').textContent = ''; showCarImage(''); }
  async function openCars() { try { await fetchCars(); resetCar(); fleetStatus = ''; fleetFolded = false; by('fleetQuery').value = ''; by('fleetGroup').value = 'model'; showFleetForm(false); by('carsModal').hidden = false; } catch (e) { alert('โหลดข้อมูลรถไม่สำเร็จ ลองรีเฟรชอีกครั้ง'); } }
  function openCar(id) { var car = cars.find(function (item) { return item.id === id; }); if (!car) return; resetCar(); editingCarId = id; var form = by('carsForm'); ['car_ref','model','license_plate','color','model_year','status','default_daily_rate','default_security_deposit','image_url','note'].forEach(function (key) { form.elements[key].value = car[key] == null ? '' : car[key]; }); form.elements.active.checked = Boolean(car.active); form.elements.edit_token.value = token(); by('carsErr').textContent = ''; showCarImage(car.image_url); showFleetForm(true); }
  function photoPayload(file) {
    return new Promise(function (resolve, reject) {
      if (!file) return resolve(null);
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024) return reject(new Error('รูปภาพต้องเป็น JPG, PNG หรือ WebP และขนาดไม่เกิน 5 MB'));
      var reader = new FileReader(); reader.onerror = function () { reject(new Error('อ่านรูปภาพไม่สำเร็จ')); }; reader.onload = function () { resolve({ image_data: String(reader.result).split(',')[1], image_type: file.type }); }; reader.readAsDataURL(file);
    });
  }
  function close(id) { by(id).hidden = true; }
  function init() {
    renderShell(); renderEnumOptions();
    by('bookingBtn').addEventListener('click', openBooking); by('carsBtn').addEventListener('click', openCars); by('settingsBtn').addEventListener('click', openSettings);
    by('bookingClose').onclick = function () { close('bookingModal'); }; by('bookingCancel').onclick = function () { close('bookingModal'); };
    by('bookingPreviewClose').onclick = closeBookingPreview; by('bookingPreviewCancel').onclick = closeBookingPreview;
    by('bookingTaxInvoice').addEventListener('change', function () { var row = by('bookingTaxCompanyRow'); row.hidden = !this.checked; if (!this.checked) by('bookingForm').elements.tax_company_name.value = ''; bookingTimes(); });
    by('checkAvailability').onclick = () => toggleAvailability(true);
    by('avRefresh').onclick = refreshAvailability;
    by('avPane').onchange = renderAvailability;
    by('avResults').onclick = function(e) {
      const button = e.target.closest('[data-choose]');
      if (!button || button.disabled) return;
      const dates = chosenDates(), id = button.dataset.choose;
      if (!FleetAvailability.range(dates)) return;
      button.disabled = true;
      openBooking({dates,id}).finally(()=>{button.disabled=false;});
    };
    function autoAvailability() {
      if (!document.hidden && !by('carsModal').hidden && !by('avPane').hidden && !by('avRefresh').disabled) refreshAvailability();
    }
    document.addEventListener('visibilitychange', autoAvailability);
    setInterval(autoAvailability,60000);
    function backToCars() {
      if (by('carsSave').disabled) return;
      if (!by('avPane').hidden) { toggleAvailability(false); return; }
      if (by('carsForm').hidden) close('carsModal');
      else { resetCar(); showFleetForm(false); }
    }
    by('carsClose').onclick = by('carsCancel').onclick = backToCars;
    by('carsNew').onclick = function () { resetCar(); showFleetForm(true); };
    by('fleetQuery').oninput = by('fleetGroup').onchange = function () { fleetFolded = false; renderCars(); };
    by('fleetCounts').onclick = function (event) {
      var button = event.target.closest('[data-state]');
      if (button) { fleetStatus = button.dataset.state; fleetFolded = false; renderCars(); }
    };
    by('fleetFold').onclick = function () {
      var groups = [...by('carsList').querySelectorAll('details')];
      fleetFolded = groups.some(g => g.open);
      groups.forEach(g => { g.open = !fleetFolded; });
      this.textContent = fleetFolded ? 'เปิดทั้งหมด' : 'พับทั้งหมด';
    };
    by('carsList').addEventListener('toggle', function () {
      fleetFolded = !by('carsList').querySelector('details[open]');
      by('fleetFold').textContent = fleetFolded ? 'เปิดทั้งหมด' : 'พับทั้งหมด';
    }, true);
    by('settingsClose').onclick = function () { close('settingsModal'); }; by('settingsCancel').onclick = function () { close('settingsModal'); };
    by('settingsChannelAdd').onclick = function () { addBookingOption('channel'); }; by('settingsLocationAdd').onclick = function () { addBookingOption('location'); };
    by('settingsGraceSave').onclick = saveRentalGrace;
    ['pickup_date','pickup_time','return_date','return_time','daily_rate','delivery_fee','booking_deposit','security_deposit','withhold_tax_5'].forEach(function (name) { by('bookingForm').elements[name].addEventListener('input', bookingTimes); by('bookingForm').elements[name].addEventListener('change', bookingTimes); });
    by('bookingCar').addEventListener('change', function () { var car = cars.find(function (item) { return item.id === by('bookingCar').value; }); if (!car) return updateBookingWarning(null); var form = by('bookingForm'); form.elements.security_deposit.value = car.default_security_deposit || 0; bookingTimes(); });
    by('carsList').addEventListener('click', function (event) { if (event.target.id === 'clearFleet') { by('fleetQuery').value = ''; fleetStatus = ''; fleetFolded = false; renderCars(); return; } var button = event.target.closest('[data-car-id]'); if (button) openCar(button.dataset.carId); });
    by('carImageFile').addEventListener('change', function () { var file = this.files && this.files[0]; if (file) showCarImage(URL.createObjectURL(file)); });
    by('carsForm').addEventListener('submit', async function (event) { event.preventDefault(); var form = by('carsForm'), tokenValue = form.elements.edit_token.value.trim(), data = {}, file = form.elements.image_file.files && form.elements.image_file.files[0]; new FormData(form).forEach(function (value, key) { if (key !== 'edit_token' && key !== 'image_file') data[key] = value; }); data.active = form.elements.active.checked; by('carsSave').disabled = true; by('carsErr').textContent = ''; try { var photo = await photoPayload(file); if (photo) Object.assign(data, photo); var response = await fetch(editingCarId ? '/api/cars/' + encodeURIComponent(editingCarId) : '/api/cars', { method: editingCarId ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json', 'X-Booking-Edit-Token': tokenValue }, body: JSON.stringify(data) }); var result = await response.json(); if (!response.ok) throw Object.assign(new Error(result.error || 'error'), { status: response.status }); try { sessionStorage.setItem('rd_edit_token', tokenValue); } catch (e) {} try { await fetchCars(); } catch (_) { close('carsModal'); alert('บันทึกรถแล้ว แต่โหลดรายการล่าสุดไม่ได้ กรุณาเปิดข้อมูลรถอีกครั้ง'); return; } resetCar(); by('fleetQuery').value = ''; fleetStatus = ''; fleetFolded = false; showFleetForm(false); by('fleetResult').textContent = '✓ บันทึกแล้ว · รถทั้งหมด ' + cars.length + ' คัน'; } catch (error) { by('carsErr').textContent = error.status === 403 ? 'รหัสผู้ดูแลไม่ถูกต้อง' : (error.message || 'บันทึกข้อมูลรถไม่สำเร็จ'); } finally { by('carsSave').disabled = false; } });
    by('bookingForm').addEventListener('submit', async function (event) {
      event.preventDefault();
      if (by('bookingSave').disabled) return;
      var form = by('bookingForm'), tokenValue = form.elements.edit_token.value.trim(), data = {}, invalid = validateBookingForm(form);
      if (invalid) {
        by('bookingErr').textContent = invalid.message;
        if (invalid.field) { invalid.field.focus(); invalid.field.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
        window.showIssueFeedback(false, 'ยังบันทึกใบจองไม่สำเร็จ', invalid.message);
        return;
      }
      new FormData(form).forEach(function (value, key) { if (key !== 'edit_token' && key !== 'wants_tax_invoice' && key !== 'withhold_tax_5' && key !== 'document_language') data[key] = value; });
      data.wants_tax_invoice = form.elements.wants_tax_invoice.checked;
      data.withhold_tax_5 = form.elements.withhold_tax_5.checked;
      data.service_total = form.dataset.serviceTotal || '0';
      var language = form.elements.document_language.value === 'th' ? 'th' : 'en';
      var selectedCar = cars.find(function (car) { return car.id === data.car_id; });
      data.car = selectedCar ? carName(selectedCar) : '';
      data.car_image_url = selectedCar && selectedCar.image_url ? selectedCar.image_url : '';
      by('bookingSave').disabled = true;
      by('bookingErr').textContent = '';
      try {
        window.showIssueFeedback(null, 'กำลังตรวจสอบคิวรถ', 'ตรวจวันรับและคืนรถก่อนบันทึก');
        const risk = bookingRisk(data,await FleetAvailability.prepare((await window.fetchRows()).map(window.prep)),true);
        if (risk) by('issueFeedback').close();
        if (risk && !await FleetAvailability.confirmRisk(data.car+'\n'+risk,'ดำเนินการต่อ')) return;
        var result = null;
        for (var attempt = 0; attempt < 2; attempt++) {
          window.showIssueFeedback(null, 'กำลังบันทึกใบจอง', 'กรุณารอสักครู่ ไม่ต้องกดซ้ำ');
          var response = await fetch('/api/bookings', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Booking-Edit-Token': tokenValue }, body: JSON.stringify(data) });
          var responseText = await response.text();
          try { result = responseText ? JSON.parse(responseText) : {}; } catch (_) {
            if (!response.ok) throw Object.assign(new Error(response.status >= 500 ? 'ระบบบันทึกขัดข้องชั่วคราว (HTTP ' + response.status + ') กรุณารีเฟรชรายการก่อนลองใหม่' : 'ระบบตอบกลับข้อมูลไม่ถูกต้อง กรุณาลองใหม่'), { status: response.status });
            throw new Error('ระบบตอบกลับข้อมูลไม่ถูกต้อง กรุณาลองใหม่');
          }
          if (response.ok) break;
          if (result.confirmation_required && !data.allow_overlap) {
            by('issueFeedback').close();
            var c = result.conflict || {}, when = [c.pickup_date, c.pickup_time, 'ถึง', c.return_date, c.return_time].filter(Boolean).join(' ');
            var detail = c.booking_no || c.customer_name ? '\nรายการที่ทับ: ' + (c.booking_no || c.customer_name) : '\nระบบพบรายการในรถคันนี้ที่เวลาทับกัน';
            if (when) detail += '\nช่วงเวลา: ' + when;
            if (!await FleetAvailability.confirmRisk('รถคันนี้มีรายการจองในช่วงเวลาเดียวกัน' + detail + '\n\nยืนยันบันทึกใบจองคิวซ้อนหรือไม่? รายการจะถูกทำเครื่องหมายไว้')) { by('bookingErr').textContent = 'ยกเลิกการบันทึกคิวซ้อนแล้ว'; return; }
            data.allow_overlap = true; continue;
          }
          throw Object.assign(new Error(result.error || 'บันทึกใบจองไม่สำเร็จ'), { status: response.status, detail: result });
        }
        if (!result || !result.id) throw new Error('ระบบไม่ยืนยันการบันทึก กรุณารีเฟรชรายการก่อนลองใหม่');
        try { sessionStorage.setItem('rd_edit_token', tokenValue); } catch (e) {}
        var documentData = Object.assign({}, data, result, { car: result.car || data.car });
        var bookingLabel = documentData.booking_no ? 'เลขจอง ' + documentData.booking_no : '';
        window.showIssueFeedback(true, 'บันทึกใบจองสำเร็จ', bookingLabel);
        close('bookingModal');
        by('rf').click();
        try {
          await previewBookingPdf(documentData, language);
        } catch (previewError) {
          window.showIssueFeedback(true, 'บันทึกใบจองสำเร็จ', 'บันทึกใบจองเรียบร้อยแล้ว แต่เปิดตัวอย่าง PDF ไม่สำเร็จ เปิดร่างจากรายการจองได้โดยไม่ต้องบันทึกซ้ำ', true);
        }
      } catch (error) {
        var conflict = error.detail && error.detail.conflict;
        var message = conflict ? error.message + ' (' + (conflict.booking_no || conflict.customer_name || 'มีรายการเดิม') + ')' : error.status === 403 ? 'รหัสผู้ดูแลไม่ถูกต้อง กรุณาตรวจสอบรหัสแล้วลองอีกครั้ง' : error.status === 503 ? 'ระบบบันทึกยังตั้งค่าไม่ครบ กรุณาแจ้งผู้ดูแลระบบ' : error.name === 'TypeError' ? 'เชื่อมต่อระบบบันทึกไม่สำเร็จ กรุณาตรวจสัญญาณอินเทอร์เน็ตแล้วลองอีกครั้ง' : (error.message || 'บันทึกใบจองไม่สำเร็จ');
        by('bookingErr').textContent = message;
        window.showIssueFeedback(false, 'ยังบันทึกใบจองไม่สำเร็จ', message);
      } finally {
        if (by('issueFeedback').dataset.result === 'pending' && by('issueFeedback').open) by('issueFeedback').close();
        by('bookingSave').disabled = false;
      }
    });
    document.addEventListener('click', async function (event) { var button = event.target.closest('[data-booking-pdf]'); if (!button) return; var item = (window.rows || []).find(function (row) { return String(row.id) === String(button.dataset.bookingPdf); }); if (!item) { alert('ไม่พบข้อมูลใบจอง โปรดรีเฟรชหน้าเว็บแล้วลองใหม่'); return; } button.disabled = true; var before = button.textContent; button.textContent = 'กำลังเปิดร่าง…'; try { await previewBookingPdf(item, button.dataset.bookingLanguage === 'th' ? 'th' : 'en'); } catch (error) { alert(error.message || 'เปิดร่างใบจองไม่สำเร็จ'); } finally { button.disabled = false; button.textContent = before; } });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
}());
