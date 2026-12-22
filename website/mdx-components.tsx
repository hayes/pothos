import { Tab, Tabs } from 'fumadocs-ui/components/tabs';
import defaultComponents from 'fumadocs-ui/mdx';
import type { MDXComponents } from 'mdx/types';
import { PreComponent } from './components/code-snippet';
import { TypeHover } from './components/code-snippet/TypeHover';

export function useMDXComponents(components: MDXComponents): MDXComponents {
  return {
    ...defaultComponents,
    ...components,
    TypeHover,
    Tab,
    Tabs,
    pre: PreComponent,
  };
}
