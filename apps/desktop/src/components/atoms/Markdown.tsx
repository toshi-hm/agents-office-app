import ReactMarkdown from 'react-markdown';
import type { Components, Options } from 'react-markdown';
import remarkCjkFriendly from 'remark-cjk-friendly';
import remarkGfm from 'remark-gfm';

const PLUGINS: Options['remarkPlugins'] = [
  // Japanese writes ranges as 3~5, which a single tilde would strike through (#282).
  [remarkGfm, { singleTilde: false }],
  // Plain CommonMark leaves **「強調」** as it is next to Japanese punctuation.
  remarkCjkFriendly,
];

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
    <ReactMarkdown remarkPlugins={PLUGINS} components={COMPONENTS}>
      {text}
    </ReactMarkdown>
  </div>
);
