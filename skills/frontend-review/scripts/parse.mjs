// Vendored @babel/parser 7.29.21 (MIT). No code from a reviewed repository is imported here.
import babel from './vendor/parser.cjs'
export function parse(source, path = 'unknown.tsx') {
  if (typeof source !== 'string') return null
  const ts = /\.[cm]?tsx?$/i.test(path)
  const plugins = ['decorators-legacy', 'importAttributes', 'explicitResourceManagement']
  if (ts) plugins.push('typescript')
  if (!ts || /x$/i.test(path)) plugins.push('jsx')
  try {
    return babel.parse(source, {
      sourceType: 'unambiguous',
      plugins,
      attachComment: false,
      allowReturnOutsideFunction: true,
    })
  } catch {
    return null
  }
}
