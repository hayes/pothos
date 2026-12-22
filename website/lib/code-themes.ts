import cuttingLight from './playground/themes/cutting-light.json';
import forestDark from './playground/themes/forest-dark.json';

export const themes = {
  // These files are VS Code themes shared with the Monaco editor.
  // Two shape reconciliations vs shiki's stricter TS types (both
  // fields shiki ignores or re-narrows at runtime):
  //  - `type` widens to `string` on JSON import → pin to a literal.
  //  - `semanticTokenColors` has object-valued entries here, but
  //    shiki types it as `Record<string, string>` and does not use
  //    it → drop it.
  light: { ...cuttingLight, type: 'light' as const, semanticTokenColors: undefined },
  dark: { ...forestDark, type: 'dark' as const, semanticTokenColors: undefined },
};
