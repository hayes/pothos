import cuttingLight from './playground/themes/cutting-light.json';
import forestDark from './playground/themes/forest-dark.json';

export const themes = {
  light: { ...cuttingLight, type: 'light' as const, semanticTokenColors: undefined },
  dark: { ...forestDark, type: 'dark' as const, semanticTokenColors: undefined },
};
