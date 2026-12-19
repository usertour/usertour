import { getThemeColors } from '@/components/themes/theme-colors';
import { convertSettings, generateStateColors } from '@usertour/helpers';
import { updateThemeField } from '../components/theme-builder/use-theme-draft';
import { cloneDeep } from '../components/theme-builder/draft-util';
import { defaultsFixture, darkFixture } from './fixtures';

describe('Theme color picker', () => {
  it('normalizes and deduplicates by value, retaining the first label and one row of colors', () => {
    const settings = convertSettings(defaultsFixture);
    settings.brandColor.background = '#AbC';
    settings.mainColor.background = '#aabbcc';
    settings.brandColor.color = '#ffffff';
    settings.mainColor.color = '#334455';
    settings.font.linkColor = '#ff0000';
    settings.buttons.primary.backgroundColor.background = '#ff9900';
    settings.buttons.secondary.backgroundColor.background = '#ff44aa';
    settings.border.borderColor = '#111111';
    settings.brandColor.hover = '#223344';
    settings.brandColor.active = '#440044';
    const colors = getThemeColors(settings, (key) => key);
    expect(colors[0]).toEqual({ color: '#aabbcc', name: 'common.colorPicker.brandBackground' });
    expect(colors.map(({ color }) => color)).toEqual([
      '#aabbcc',
      '#ffffff',
      '#334455',
      '#ff0000',
      '#ff9900',
      '#ff44aa',
      '#111111',
      '#223344',
    ]);
  });

  it.each([defaultsFixture, darkFixture])(
    'derives preview colors without changing the source theme',
    (settings) => {
      const before = cloneDeep(settings);
      const next = updateThemeField(settings, 'brandColor.background', '#135a91');
      const states = generateStateColors('#135a91', settings.brandColor.color);
      expect(next.brandColor.autoHover).toBe(states.hover);
      expect(next.brandColor.autoActive).toBe(states.active);
      expect(settings).toEqual(before);
    },
  );

  it('resolves the reset swatch from the theme even while the field is overridden', () => {
    const path = 'buttons.primary.backgroundColor.background';
    const explicit = updateThemeField(defaultsFixture, path, '#ee5522');
    const inherited = convertSettings(updateThemeField(explicit, path, 'Auto'));
    expect(inherited.buttons.primary.backgroundColor.background).toBe(
      explicit.brandColor.background,
    );
    expect(explicit.buttons.primary.backgroundColor.background).toBe('#ee5522');
  });
});
