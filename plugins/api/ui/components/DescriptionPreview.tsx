import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

export default function DescriptionPreview({ source }: { source: string }) {
  return (
    <div className="min-w-0 overflow-auto leading-relaxed [overflow-wrap:anywhere] [&_ul]:list-disc [&_ol]:list-decimal [&_ul]:pl-5 [&_ol]:pl-5 [&_pre]:overflow-auto [&_pre]:rounded [&_pre]:bg-gray-500/10 [&_pre]:p-3 [&_table]:border-collapse [&_td]:border [&_th]:border [&_td]:border-solid [&_th]:border-solid [&_td]:border-gray-500/30 [&_th]:border-gray-500/30 [&_td]:p-2 [&_th]:p-2 [&_th]:bg-gray-500/10 [&_blockquote]:ml-0 [&_blockquote]:border-l-2 [&_blockquote]:pl-3">
      <Markdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          // Imported descriptions must not load external resources or navigate the webview.
          img: ({ alt }) => <span>{alt}</span>,
          a: ({ children }) => <span className="underline">{children}</span>,
        }}
      >
        {source}
      </Markdown>
    </div>
  );
}
