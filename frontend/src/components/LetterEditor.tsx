"use client";
// Inline rich-text letter editor (AC-6.5). Output is sanitised again on the server with a strict allow-list (no attributes, links or scripts).
import { useEffect } from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Button } from "@carbon/react";

export function LetterEditor({ html, readOnly, onChange }: { html: string; readOnly: boolean; onChange: (html: string) => void }): React.ReactNode {
  const editor = useEditor({
    extensions: [StarterKit.configure({ heading: { levels: [3] }, blockquote: false, code: false, codeBlock: false, horizontalRule: false, strike: false, link: false, underline: false })],
    content: html,
    editable: !readOnly,
    immediatelyRender: false,
    onUpdate: ({ editor: e }) => onChange(e.getHTML()),
  });
  useEffect(() => { if (editor && editor.getHTML() !== html) editor.commands.setContent(html, { emitUpdate: false }); }, [html, editor]);
  useEffect(() => { editor?.setEditable(!readOnly); }, [readOnly, editor]);
  if (!editor) return null;
  return (
    <div>
      {!readOnly && (
        <div className="toolbar" role="toolbar" aria-label="Letter formatting">
          <Button size="sm" kind={editor.isActive("bold") ? "primary" : "tertiary"} onClick={() => editor.chain().focus().toggleBold().run()}>Bold</Button>
          <Button size="sm" kind={editor.isActive("italic") ? "primary" : "tertiary"} onClick={() => editor.chain().focus().toggleItalic().run()}>Italic</Button>
          <Button size="sm" kind={editor.isActive("bulletList") ? "primary" : "tertiary"} onClick={() => editor.chain().focus().toggleBulletList().run()}>Bullets</Button>
          <Button size="sm" kind={editor.isActive("heading", { level: 3 }) ? "primary" : "tertiary"} onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}>Heading</Button>
        </div>
      )}
      <div className="letter-editor"><EditorContent editor={editor} aria-label="Resolution letter" /></div>
    </div>
  );
}
