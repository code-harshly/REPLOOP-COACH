/**
 * Brand contract: the Coach app shares the REPLOOP visual identity.
 * These tokens must stay identical to the client app (v1) — any drift
 * here means the two apps no longer feel like one brand.
 */
import { DARK_THEME, LIGHT_THEME } from './tokens';
import { SPACING, BORDER_RADIUS } from './spacing';

describe('brand parity with REPLOOP client app', () => {
  it('dark theme stays pure-black monochrome', () => {
    expect(DARK_THEME.bg).toBe('#000000');
    expect(DARK_THEME.surface).toBe('#000000');
    expect(DARK_THEME.textPrimary).toBe('#FFFFFF');
    expect(DARK_THEME.accent).toBe('#FFFFFF');
    expect(DARK_THEME.onAccent).toBe('#000000');
  });

  it('light theme stays white/black monochrome', () => {
    expect(LIGHT_THEME.bg).toBe('#FFFFFF');
    expect(LIGHT_THEME.textPrimary).toBe('#0A0A0A');
    expect(LIGHT_THEME.accent).toBe('#0A0A0A');
    expect(LIGHT_THEME.onAccent).toBe('#FFFFFF');
  });

  it('accent/onAccent always contrast (both modes)', () => {
    for (const theme of [DARK_THEME, LIGHT_THEME]) {
      expect(theme.accent).not.toBe(theme.onAccent);
      expect(theme.textPrimary).not.toBe(theme.bg);
    }
  });

  it('spacing stays on the 4px system', () => {
    for (const value of Object.values(SPACING)) {
      expect(value % 4).toBe(0);
    }
    expect(BORDER_RADIUS.lg).toBe(16);
    expect(BORDER_RADIUS.full).toBe(999);
  });
});
