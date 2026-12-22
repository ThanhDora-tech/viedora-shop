// Load the repository's TS, with no global require hooks or writes to app files.
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');
const root = path.resolve(__dirname, '../../..');
const cache = new Map();
const unavailable = () => { throw new Error('Integration dependency outside unit scope'); };

// Read the application's enum declarations instead of maintaining test copies.
const schema = fs.readFileSync(path.join(root, 'apps/services/order-service/prisma/schema.prisma'), 'utf8');
const prisma = { Prisma: { TransactionIsolationLevel: { Serializable: 'Serializable' } } };
for (const [, name, body] of schema.matchAll(/enum\s+(\w+)\s*\{([^}]*)\}/g)) {
  const names = body.split('\n').map(line => line.trim().match(/^\w+/)?.[0]).filter(Boolean);
  prisma[name] = Object.fromEntries(names.map(value => [value, value]));
}

function source(file) {
  const filename = path.resolve(root, file + '.ts');
  if (!filename.startsWith(root + path.sep)) throw new Error('Unexpected source path');
  if (cache.has(filename)) return cache.get(filename);
  const text = fs.readFileSync(filename, 'utf8');
  const compiled = ts.transpileModule(text, {
    fileName: filename, reportDiagnostics: true,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      experimentalDecorators: true, esModuleInterop: true,
    },
  });
  for (const d of compiled.diagnostics) {
    if (d.category === ts.DiagnosticCategory.Error) throw new Error(String(d.messageText));
  }
  function dependency(id) {
    if (id === 'zod') return require('zod');
    if (id === 'convex/values') return {
      ConvexError: class extends Error {
        constructor(data) { super(data.message); this.data = data; }
      },
      v: { id: String, string: String, bytes: String, optional: String },
    };
    if (id === '../_generated/server') {
      const wrap = definition => definition.handler;
      return { action: wrap, internalMutation: wrap, mutation: wrap, query: wrap };
    }
    if (['../_generated/api', './models', './rag'].includes(id)) return {};
    if (id === 'ai') return { generateText: unavailable };
    if (id === '@nestjs/common') return {
      Injectable: () => target => target,
      NotFoundException: class extends Error {}, BadRequestException: class extends Error {},
    };
    if (id === '@common/utils/order-code.util') return { generateCode: unavailable };
    if (id === '@common/configurations/pagination.config') return { PaginationConfiguration: {} };
    if (id.endsWith('/generated/prisma-client/client')) return prisma;
    if (id.startsWith('@common/constants/')) return source('libs/constants/src/lib/' + path.basename(id));
    if (id.startsWith('.')) return source(path.resolve(path.dirname(filename), id));
    throw new Error('Unmapped dependency: ' + id);
  }
  const exports = {};
  const run = new Function('require', 'exports', compiled.outputText + '\n//# sourceURL=' + filename);
  run(dependency, exports);
  cache.set(filename, exports);
  return exports;
}

module.exports = (service, module, file) =>
  source('apps/services/' + service + '-service/src/app/modules/' + module + '/' + file);
module.exports.knowledge = () => source('libs/convex/convex/bot/files');
