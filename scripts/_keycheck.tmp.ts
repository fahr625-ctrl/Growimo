import { de } from '~/i18n/de';
import { en } from '~/i18n/en';
const keys = ['image_studio_prompt_format_pinterest','image_studio_prompt_format_etsy','image_studio_prompt_format_instagram','image_studio_prompt_format_blog','image_studio_format_pinterest','image_studio_alt_placeholder'];
for (const k of keys) {
  console.log(k, '| de:', JSON.stringify((de as any)[k])?.slice(0, 60), '| en:', JSON.stringify((en as any)[k])?.slice(0, 60));
}
process.exit(0);
