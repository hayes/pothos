import { Tab, Tabs } from 'fumadocs-ui/components/tabs';
import defaultComponents from 'fumadocs-ui/mdx';
import type { MDXComponents } from 'mdx/types';
import { PreComponent, TypeHint } from './components/code-snippet/PreComponent';

export function useMDXComponents(components: MDXComponents): MDXComponents {
  return {
    ...defaultComponents,
    ...components,
    TypeHint,
    Tab,
    Tabs,
    pre: PreComponent,
  };
}
