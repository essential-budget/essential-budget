import ts from "typescript";

const visibleProps = new Set([
  "title",
  "label",
  "placeholder",
  "aria-label",
  "aria-description",
  "alt",
  "header",
  "subHeader",
  "message",
  "helperText",
  "errorText",
  "cancelText",
  "okText",
  "searchText",
]);

/** Inspect syntax, not regular expressions, so formatting and expression literals cannot bypass the check. */
export function uiStringIssues(source: string): number[] {
  const tree = ts.createSourceFile(
    "ui.tsx",
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const issues: number[] = [];
  const inspect = (node: ts.Node): void => {
    if (ts.isJsxText(node) && node.text.trim())
      issues.push(node.getStart(tree));
    if (
      ts.isJsxAttribute(node) &&
      visibleProps.has(node.name.getText(tree)) &&
      node.initializer &&
      ts.isStringLiteral(node.initializer) &&
      node.initializer.text.trim()
    )
      issues.push(node.initializer.getStart(tree));
    if (
      ts.isJsxExpression(node) &&
      node.expression &&
      (!ts.isJsxAttribute(node.parent) ||
        visibleProps.has(node.parent.name.getText(tree)))
    ) {
      const literals = (value: ts.Node): void => {
        if (
          ts.isStringLiteral(value) ||
          ts.isNoSubstitutionTemplateLiteral(value)
        ) {
          if (value.text.trim()) issues.push(value.getStart(tree));
        } else if (ts.isConditionalExpression(value)) {
          literals(value.whenTrue);
          literals(value.whenFalse);
        } else if (ts.isParenthesizedExpression(value))
          literals(value.expression);
        else if (ts.isArrayLiteralExpression(value))
          value.elements.forEach(literals);
        else if (ts.isBinaryExpression(value)) {
          if (
            value.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
          )
            literals(value.right);
          else if (
            [
              ts.SyntaxKind.BarBarToken,
              ts.SyntaxKind.QuestionQuestionToken,
              ts.SyntaxKind.PlusToken,
            ].includes(value.operatorToken.kind)
          ) {
            literals(value.left);
            literals(value.right);
          }
        } else if (ts.isTemplateExpression(value)) {
          if (
            value.head.text.trim() ||
            value.templateSpans.some((span) => span.literal.text.trim())
          )
            issues.push(value.getStart(tree));
          value.templateSpans.forEach((span) => literals(span.expression));
        }
      };
      literals(node.expression);
    }
    ts.forEachChild(node, inspect);
  };
  inspect(tree);
  return issues;
}
