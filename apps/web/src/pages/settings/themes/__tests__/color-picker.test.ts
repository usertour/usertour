import { getThemeColors } from '@/components/themes/theme-colors';
import { convertSettings, generateStateColors } from '@usertour/helpers';
import {
  normalizeDraftSnapshot,
  updateThemeField,
} from '../components/theme-builder/use-theme-draft';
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

  it('treats reverting an uppercase baseline hex color to canonical lowercase as clean', () => {
    // defaultSettings stores mainColor.background as '#FFFFFF' while the picker emits '#ffffff'.
    const baseline = { base: defaultsFixture, variations: [] };
    const edited = updateThemeField(defaultsFixture, 'mainColor.background', '#ff0000');
    const reverted = updateThemeField(edited, 'mainColor.background', '#ffffff');
    expect(normalizeDraftSnapshot({ base: edited, variations: [] })).not.toEqual(
      normalizeDraftSnapshot(baseline),
    );
    expect(normalizeDraftSnapshot({ base: reverted, variations: [] })).toEqual(
      normalizeDraftSnapshot(baseline),
    );
  });

  it('treats resetting an Auto button color back to Auto as clean despite cascaded autoHover/autoActive keys', () => {
    const path = 'buttons.primary.backgroundColor.background';
    const baseline = { base: defaultsFixture, variations: [] };
    const edited = updateThemeField(defaultsFixture, path, '#ee5522');
    const revertedToAuto = updateThemeField(edited, path, 'Auto');
    const explicitSameColor = updateThemeField(edited, path, defaultsFixture.brandColor.background);

    expect(normalizeDraftSnapshot({ base: revertedToAuto, variations: [] })).toEqual(
      normalizeDraftSnapshot(baseline),
    );
    // Changing Auto to an explicit hex with the same resolved color still changes intent.
    expect(normalizeDraftSnapshot({ base: explicitSameColor, variations: [] })).not.toEqual(
      normalizeDraftSnapshot(baseline),
    );
  });

  it('normalizes variation settings without mutating variation conditions', () => {
    const variation = {
      id: 'var-1',
      name: 'Dark',
      conditions: [],
      settings: cloneDeep(defaultsFixture),
    };
    const baseline = { base: defaultsFixture, variations: [variation] };
    const revertedVariation = {
      ...variation,
      settings: updateThemeField(
        updateThemeField(variation.settings, 'mainColor.background', '#112233'),
        'mainColor.background',
        '#ffffff',
      ),
    };
    expect(
      normalizeDraftSnapshot({ base: defaultsFixture, variations: [revertedVariation] }),
    ).toEqual(normalizeDraftSnapshot(baseline));
  });

  it('keeps dependent button hover/active colors in sync when brandColor.color changes', () => {
    const path = 'buttons.primary.backgroundColor.background';
    const withButtonBg = updateThemeField(defaultsFixture, path, '#ff0000');
    const saved = updateThemeField(withButtonBg, 'brandColor.color', '#000000');
    const edited = updateThemeField(saved, path, '#00ff00');
    const reverted = updateThemeField(edited, path, '#ff0000');

    expect(convertSettings(reverted).buttons.primary.backgroundColor).toEqual(
      convertSettings(saved).buttons.primary.backgroundColor,
    );
    expect(normalizeDraftSnapshot({ base: reverted, variations: [] })).toEqual(
      normalizeDraftSnapshot({ base: saved, variations: [] }),
    );
  });

  it('flags a draft as dirty when recomputing stale persisted autoHover/autoActive changes rendered hover/active', () => {
    const path = 'buttons.primary.backgroundColor.background';
    const staleBaseline = cloneDeep(defaultsFixture);
    staleBaseline.brandColor.color = '#000000';
    staleBaseline.buttons.primary.backgroundColor.background = '#ff0000';
    // Stale caches left over from an earlier brandColor.color === '#ffffff'
    staleBaseline.buttons.primary.backgroundColor.autoHover = '#ff3030';
    staleBaseline.buttons.primary.backgroundColor.autoActive = '#e20000';

    const edited = updateThemeField(staleBaseline, path, '#00ff00');
    const reverted = updateThemeField(edited, path, '#ff0000');

    expect(convertSettings(reverted).buttons.primary.backgroundColor.hover).not.toBe(
      convertSettings(staleBaseline).buttons.primary.backgroundColor.hover,
    );
    expect(normalizeDraftSnapshot({ base: reverted, variations: [] })).not.toEqual(
      normalizeDraftSnapshot({ base: staleBaseline, variations: [] }),
    );
  });
});
