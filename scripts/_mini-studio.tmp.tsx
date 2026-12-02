import { renderToString } from 'react-dom/server';
import React from 'react';
import { de as deRaw } from '~/i18n/de';
import { I18nProvider, useTranslation } from '~/i18n';
import { ImageStudio } from '~/components/ImageStudio';

function Probe() {
  const { t, locale } = useTranslation();
  console.log('[probe] locale=', locale);
  console.log('[probe] t.image_studio_prompt_format_pinterest =', JSON.stringify(t.image_studio_prompt_format_pinterest)?.slice(0, 50));
  console.log('[probe] typeof t =', typeof t, '| constructor:', t?.constructor?.name);
  const nearby = Object.keys(t as any).filter((k) => k.includes('prompt_format'));
  console.log('[probe] prompt_format keys present in t:', nearby);
  console.log('[probe] deRaw same as t?', (t as any) === (deRaw as any));
  return null;
}

try {
  const html = renderToString(
    <I18nProvider>
      <Probe />
      <ImageStudio productIdea="Testprodukt" />
    </I18nProvider>,
  );
  console.log('[mini] OK htmlLen=', html.length);
  process.exit(0);
} catch (e) {
  console.error('[mini] CRASH', e);
  process.exit(1);
}
