import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { readOnly$, useCodeBlockEditorContext, type CodeBlockEditorProps } from "@mdxeditor/editor";
import { useCellValue } from "@mdxeditor/gurx";
import { useCodeBlockContextDelete } from "./codeBlockSelectionDelete";
import { MermaidDiagram } from "./MermaidDiagram";

export function MermaidCodeBlockEditor({ code, focusEmitter }: CodeBlockEditorProps) {
  const { t } = useTranslation();
  const { setCode, parentEditor, lexicalNode } = useCodeBlockEditorContext();
  const blockRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [sourceOpen, setSourceOpen] = useState(false);
  const editable = !useCellValue(readOnly$);
  const showSource = sourceOpen && editable;
  useCodeBlockContextDelete(blockRef, parentEditor, lexicalNode);

  useEffect(() => {
    focusEmitter.subscribe(() => {
      if (!editable) return;
      setSourceOpen(true);
      window.requestAnimationFrame(() => textareaRef.current?.focus());
    });
  }, [editable, focusEmitter]);

  return (
    <div ref={blockRef} className="mermaid-editor-card" data-context-menu="code-block">
      <MermaidDiagram
        code={code}
        actionsVisible={showSource}
        actions={
          editable && (
            <button
              type="button"
              aria-expanded={showSource}
              onClick={() => setSourceOpen((open) => !open)}
            >
              {showSource
                ? t("markdown.mermaid.hideSource", { defaultValue: "收起源码" })
                : t("markdown.mermaid.editSource", { defaultValue: "编辑源码" })}
            </button>
          )
        }
      >
        {showSource && (
          <textarea
            ref={textareaRef}
            value={code}
            onChange={(event) => setCode(event.target.value)}
            onKeyDown={(event) => event.stopPropagation()}
            spellCheck={false}
            className="mermaid-editor-source"
            aria-label={t("markdown.mermaid.source", { defaultValue: "流程图源码" })}
          />
        )}
      </MermaidDiagram>
    </div>
  );
}
