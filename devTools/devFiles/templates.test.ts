import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { DEV_FILES_TEMPLATES, renderTemplate, TEMPLATE_VAR_PATTERN } from './templates';

// p842 D6: every template renders with sample vars into a module that parses, every placeholder
// replaced (the templates compile as they are: `tsc` checks them in `devTools/devFiles/templates/`)

describe.each(Object.entries(DEV_FILES_TEMPLATES))('the %s template', (_id, template) => {
  const vars = Object.fromEntries(template.vars.map((name, i) => [name, `sample${i}Value`]));

  it('has identifiers for placeholders and an asset-id suffix', () => {
    expect(template.vars.every((name) => TEMPLATE_VAR_PATTERN.test(name))).toBe(true);
    expect(template.suffix).toMatch(/^\.[a-z]+\.ts$/);
  });

  it('renders with no placeholder left, each value in its place', async () => {
    const text = await renderTemplate(template, vars);
    for (const name of template.vars) expect(text).not.toMatch(new RegExp(`\\b${name}\\b`));
    for (const value of Object.values(vars)) expect(text).toContain(value);
  });

  it('renders a module without syntax errors', async () => {
    const text = await renderTemplate(template, vars);
    const { diagnostics } = ts.transpileModule(text, {
      reportDiagnostics: true,
      fileName: `x${template.suffix}`,
    });
    expect(diagnostics ?? []).toEqual([]);
  });
});
