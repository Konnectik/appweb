// Number ranges supported by the Netwallet Cameroon collection API.
// Prefix validation is not a check of account ownership or account status.
/** @param {unknown} raw @returns {string | null} */
export function normalizeCameroonPhone(raw) {
  if (typeof raw !== 'string') return null;
  const input = raw.trim().replace(/[\s()-]/g, '');
  if (/^6\d{8}$/.test(input)) return '237' + input;
  if (/^\+2376\d{8}$/.test(input)) return input.slice(1);
  if (/^002376\d{8}$/.test(input)) return input.slice(2);
  if (/^2376\d{8}$/.test(input)) return input;
  return null;
}
/** @param {unknown} raw @returns {'mtn' | 'orange' | null} */
export function detectCameroonOperator(raw) {
  const phone = normalizeCameroonPhone(raw);
  if (!phone) return null;
  const prefix = Number(phone.slice(3, 6));
  if ((prefix >= 650 && prefix <= 654) || (prefix >= 670 && prefix <= 689)) return 'mtn';
  if ((prefix >= 655 && prefix <= 659) || (prefix >= 690 && prefix <= 699)) return 'orange';
  return null;
}
