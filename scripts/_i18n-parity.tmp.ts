import { de } from '~/i18n/de';
import { en } from '~/i18n/en';
const dk = Object.keys(de), ek = Object.keys(en);
const missingInEn = dk.filter(k => !(k in en));
const missingInDe = ek.filter(k => !(k in de));
console.log('de keys:', dk.length, 'en keys:', ek.length);
console.log('MISSING IN EN:', JSON.stringify(missingInEn));
console.log('MISSING IN DE:', JSON.stringify(missingInDe));
// types where en value is not a string
const nonStringEn = ek.filter(k => typeof (en as any)[k] !== 'string');
console.log('NON-STRING EN VALUES:', JSON.stringify(nonStringEn));
const nonStringDe = dk.filter(k => typeof (de as any)[k] !== 'string');
console.log('NON-STRING DE VALUES:', JSON.stringify(nonStringDe));
process.exit(0);
