import ReactMarkdown from 'react-markdown';
import type { Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

/**
 * Agent output is untrusted: raw HTML is not rendered, images are never fetched and links do not
 * navigate the app window. The address is shown so it can be copied.
 */
const COMPONENTS: Components = {
  a: ({ href, children }) => (
    <span className="markdown__link">
      {children}
      {href && String(children) !== href && <span className="markdown__url">（{href}）</span>}
    </span>
  ),
  img: ({ alt }) => <span>［画像: {alt || '説明なし'}］</span>,
  pre: ({ children, node }) => {
    const code = node?.children[0];
    const classes = code?.type === 'element' ? code.properties.className : undefined;
    return Array.isArray(classes) && classes.includes('language-agents-office') ? (
      <details className="markdown__block">
        <summary>社員からシステムへの指示</summary>
        <pre>{children}</pre>
      </details>
    ) : (
      <pre>{children}</pre>
    );
  },
  table: ({ children }) => (
    <div className="markdown__table">
      <table>{children}</table>
    </div>
  ),
};

export const Markdown = ({ text }: { text: string }) => (
  <div className="markdown">
    <ReactMarkdown remarkPlugins={[remarkGfm]} components={COMPONENTS}>
      {text}
    </ReactMarkdown>
  </div>
);
