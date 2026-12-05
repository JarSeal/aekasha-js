import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../paths';
import { DEV_FILES_TEMPLATES, renderTemplate, TEMPLATE_VAR_PATTERN } from './templates';

// p842 D6: every template renders with sample vars into a module that parses, every placeholder
// replaced (the templates compile as they are: `tsc` checks them in `devTools/devFiles/templates/`)

/** The project's compiler options (`tsconfig.json`), which the rendered modules are parsed with */
const getProjectCompilerOptions = () => {
  const configPath = ts.findConfigFile(ROOT, ts.sys.fileExists, 'tsconfig.json') as string;
  const { config } = ts.readConfigFile(configPath, ts.sys.readFile);
  return ts.parseJsonConfigFileContent(config, ts.sys, ROOT).options;
};

const compilerOptions = getProjectCompilerOptions();

describe.each(Object.entries(DEV_FILES_TEMPLATES))('the %s template', (_id, template) => {
  const vars = Object.fromEntries(template.vars.map((name, i) => [name, `sample${i}Value`]));

  it('has identifiers for placeholders and an asset-id or a scene file suffix', () => {
    expect(template.vars.every((name) => TEMPLATE_VAR_PATTERN.test(name))).toBe(true);
    expect(template.suffix).toMatch(/^(\.[a-z]+)?\.ts$/);
  });

  it('renders with no placeholder left, each value in its place', async () => {
    const text = await renderTemplate(template, vars);
    for (const name of template.vars) expect(text).not.toMatch(new RegExp(`\\b${name}\\b`));
    for (const value of Object.values(vars)) expect(text).toContain(value);
  });

  it('renders a module without syntax errors, with the project’s compiler options', async () => {
    const text = await renderTemplate(template, vars);
    const { diagnostics } = ts.transpileModule(text, {
      compilerOptions,
      reportDiagnostics: true,
      fileName: `x${template.suffix}`,
    });
    expect(diagnostics ?? []).toEqual([]);
  });
});

// p844 D2
describe('the sceneFile template', () => {
  it('exports the async `scene` the load awaits, and names the scene’s JSON', async () => {
    const text = await renderTemplate(DEV_FILES_TEMPLATES.sceneFile, { TemplateId: 'harbour' });
    expect(text).toMatch(/^export const scene = async \(\) => \{$/m);
    expect(text).toContain('`harbour.scene.json`');
  });
});
