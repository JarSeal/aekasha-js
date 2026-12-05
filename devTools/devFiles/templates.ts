import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { DevFilesError } from './http';

/**
 * Template writes (p842 D6): a code file the dev file server writes from one of its fixed
 * templates (`templates/<id>.ts`), never from code a request sends. A template is a real module
 * that compiles as it is (`tsc` checks it); its placeholders are identifiers (`TemplateId`), each
 * replaced as a whole word by its value, itself an identifier, so a value can't add code.
 */

/** A template: its file in `templates/`, the suffix a file made from it must have, and its
 * placeholders */
export type DevFilesTemplate = {
  file: string;
  /** `.tsl.ts`: an asset-id name, which the layout's PascalCase rule leaves as it is */
  suffix: string;
  vars: readonly string[];
};

/** The templates by id */
export const DEV_FILES_TEMPLATES: Record<string, DevFilesTemplate> = {
  // A PostFX pass's `tslFile` (`<id>.tsl.ts`), the PostFX Create form's
  postFx: { file: 'postFx.ts', suffix: '.tsl.ts', vars: ['TemplateId'] },
  // A TSL material's `tslFile` (p843 D2), the material Create form's: its colour input alone
  tslMaterial: { file: 'tslMaterial.ts', suffix: '.tsl.ts', vars: ['TemplateId'] },
  // The same over a `surface` texture set input, when the form picks one: a separate file, so a
  // material without a set imports nothing of the toolkit
  tslSurfaceMaterial: { file: 'tslSurfaceMaterial.ts', suffix: '.tsl.ts', vars: ['TemplateId'] },
  // A scene's `sceneFile` (`<sceneId>.ts`, p844 D2), the scene Create form's: an empty `scene`
  // function. The app's files aren't held to the PascalCase rule, so the plain `.ts` suffix
  sceneFile: { file: 'sceneFile.ts', suffix: '.ts', vars: ['TemplateId'] },
};

/** What a placeholder's name and value must be: an identifier */
export const TEMPLATE_VAR_PATTERN = /^[A-Za-z][A-Za-z0-9_]*$/;

const TEMPLATES_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'templates');

// A declaration, not an arrow: a call of a `never` function narrows only then (p619 K2)
function badRequest(message: string): never {
  throw new DevFilesError('BAD_REQUEST', message);
}

/**
 * A template write's template and vars, checked: a known template, a path with its suffix, and
 * exactly its placeholders, each an identifier. Throws BAD_REQUEST otherwise.
 */
export const checkTemplateWrite = (
  writePath: string,
  templateId: unknown,
  vars: unknown
): { template: DevFilesTemplate; vars: Record<string, string> } => {
  if (
    typeof templateId !== 'string' ||
    !Object.prototype.hasOwnProperty.call(DEV_FILES_TEMPLATES, templateId)
  ) {
    badRequest(
      `${writePath}: no template "${String(templateId)}" (${Object.keys(DEV_FILES_TEMPLATES).join(', ')})`
    );
  }
  const template = DEV_FILES_TEMPLATES[templateId];
  if (!writePath.endsWith(template.suffix)) {
    badRequest(
      `${writePath}: a file from the "${templateId}" template ends with ${template.suffix}`
    );
  }
  if (!vars || typeof vars !== 'object' || Array.isArray(vars)) {
    badRequest(`${writePath}: vars must be an object`);
  }
  const names = Object.keys(vars);
  const unknown = names.find((name) => !template.vars.includes(name));
  if (unknown !== undefined) badRequest(`${writePath}: the template has no var "${unknown}"`);
  const checked: Record<string, string> = {};
  for (const name of template.vars) {
    const value = (vars as Record<string, unknown>)[name];
    if (typeof value !== 'string' || !TEMPLATE_VAR_PATTERN.test(value)) {
      badRequest(
        `${writePath}: var "${name}" must be an identifier (${TEMPLATE_VAR_PATTERN.source})`
      );
    }
    checked[name] = value;
  }
  return { template, vars: checked };
};

/** A template's text with each placeholder replaced as a whole word, unformatted */
export const renderTemplate = async (template: DevFilesTemplate, vars: Record<string, string>) => {
  const text = await fs.readFile(path.join(TEMPLATES_DIR, template.file), 'utf-8');
  return Object.entries(vars).reduce(
    (result, [name, value]) => result.replace(new RegExp(`\\b${name}\\b`, 'g'), value),
    text
  );
};
