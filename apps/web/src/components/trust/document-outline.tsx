import { Children, cloneElement, isValidElement, type ReactNode } from "react";

type Section = { id?: string; children?: ReactNode; tabIndex?: number };

export function DocumentOutline({ children }: { children: ReactNode }) {
  const entries = Children.toArray(children).map((node, index) => {
    if (!isValidElement<Section>(node) || node.type !== "section") return { node };
    const heading = Children.toArray(node.props.children).find(
      child => isValidElement<Section>(child) && child.type === "h2",
    );
    if (!isValidElement<Section>(heading) || typeof heading.props.children !== "string") return { node };
    const id = node.props.id || `document-part-${index + 1}`;
    return { node: cloneElement(node, { id, tabIndex: -1 }), id, title: heading.props.children };
  });
  const sections = entries.flatMap(e => e.id && e.title ? [{ id: e.id, title: e.title }] : []);
  return <>{sections.length > 2 ? <nav aria-label="이 문서의 내용" className="document-outline">
    <details><summary>이 문서의 내용 <span>({sections.length})</span></summary>
      <ul>{sections.map(s => <li key={s.id}><a href={`#${s.id}`}>{s.title}</a></li>)}</ul>
    </details>
  </nav> : null}{entries.map(e => e.node)}</>;
}
