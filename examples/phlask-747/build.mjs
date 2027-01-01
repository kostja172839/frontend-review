import fs from 'node:fs'
import path from 'node:path'
import {build} from 'esbuild'
import {execFileSync} from 'node:child_process'
const ref = {
  before: '573c1aad4be74fd2b8f03d9ef847498c52af1b89',
  after: '9786bab86f08c9703f302e56ffc3434c914518e2'
}
const git = (...args) => execFileSync('git',['-C','upstream',...args],{encoding:'utf8'}).trim()
if (git('rev-parse','HEAD') !== ref.after || git('diff','--name-only','HEAD')) throw Error('Checkout is not clean')
const affected=git('diff','--name-only',ref.before,ref.after).split(/\r?\n/)
if (affected.join() !== 'src/components/MobileHead/MobileHead.tsx,src/components/Overlay/Overlay.tsx') throw Error('Unexpected paths')
const src=path.resolve('upstream/src')
const stubs = {
 'icons': 'export {default as PhlaskV2} from "icons/PhlaskV2";export {default as SearchIcon} from "icons/SearchIcon";',
 './SearchBar.module.scss': 'export default {root:"phlaskSearch", "search-icon":"phlaskSearchIcon"}',
 'components/Toolbar/Toolbar': 'import D from "components/Toolbar/DesktopToolbar";import M from "components/Toolbar/MobileToolbar";import useMobile from "hooks/useIsMobile";export default function Toolbar(){const C=useMobile()?M:D;return <C onNearMeClick={()=>{}}/>}',
 'hooks/useActiveFilters': 'export default ()=>({hasActiveFilters:false})',
 'hooks/useResourceType': 'export const ResourceType={WATER:"water",FOOD:"food",BATHROOM:"bathroom",FORAGE:"forage"};export default ()=>({resourceType:ResourceType.WATER})',
 'hooks/useActiveSearchLocation': 'export const LOCATION_QUERY_PARAM = "q";export default ()=>({onChangeActiveSearchLocation:()=>{}})',
 'hooks/useGooglePlacesAutocomplete': 'export default ()=>({isFetching:false,onDebouncedChange:()=>{},onChange:()=>{},suggestions:[]})',
 'hooks/queries/useGetGooglePlaceById':'export default ()=>({data:null})',
 '@vis.gl/react-google-maps':'export const useMap=()=>null;export const toLatLngLiteral=()=>null;'
}
for (const modal of ['AddResourceModal','SelectedResource','ChooseResourceType','Filter']) stubs['components/'+modal+'/'+modal]='export default ()=>null'
for(const [key,name] of Object.entries({About:'About',JoinTheTeam:'Join the team',Contact:'Contact'})){
 stubs['components/'+key+'/'+key]='export default ()=><section style={{padding:24}} data-panel="'+key+'"><h2>'+name+'</h2><p>Local test destination</p></section>'
}
const font=fs.readFileSync('node_modules/@fontsource/inter/files/inter-latin-500-normal.woff2','base64')
const css='@font-face{font-family:Inter;font-weight:500;src:url(data:font/woff2;base64,'+font+') format("woff2")}'+
fs.readFileSync('upstream/src/App.scss','utf8')+fs.readFileSync('upstream/src/components/SearchBar/SearchBar.module.scss','utf8').replaceAll('.root','.phlaskSearch').replaceAll('.search-icon','.phlaskSearchIcon')+
'body{background:#e6edf2 !important}'
for(const [label,sha] of Object.entries(ref)){
 const bundle=await build({
  bundle:true, write:false, jsx:'automatic', target:['chrome110'], minify:true, legalComments:'inline',logLevel:'silent',nodePaths:[src],
  define:{'process.env.NODE_ENV':'"production"'},
  plugins:[{name:'fixture',setup(ctx){
   ctx.onResolve({filter:/.*/},args=>Object.hasOwn(stubs,args.path)?{namespace:'local',path:args.path}:undefined)
   ctx.onLoad({filter:/.*/,namespace:'local'},({path:p})=>({contents:stubs[p],loader:'tsx',resolveDir:src}))
   ctx.onLoad({filter:/(MobileHead|Overlay)\.tsx$/},({path:p})=>{
    const f=path.relative(path.resolve('upstream'),p).replaceAll('\\','/')
    if(!affected.includes(f))throw Error(f)
    return {contents:git('show',sha+':'+f),loader:'tsx',resolveDir:path.dirname(p)}
   })
  }}],
  stdin:{contents:'import {createRoot} from "react-dom/client";import {CssBaseline} from "@mui/material";import Toolbar from "components/Providers/ToolbarContextProvider";import Theme from "components/Providers/ThemeProvider";import Overlay from "components/Overlay/Overlay";createRoot(document.getElementById("root")).render(<Toolbar><Theme><CssBaseline/><Overlay/></Theme></Toolbar>)',loader:'tsx',resolveDir:src}
 })
 fs.mkdirSync(label,{recursive:true})
 fs.writeFileSync(label+'/index.html','<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; font-src data:; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'"><title>PHLASK · Local overlay test · '+sha.slice(0,7)+'</title><style>'+css+'</style></head><body><div id="root"></div><script>'+bundle.outputFiles[0].text.replaceAll('</script','<\\/script')+'</script></body></html>')
 console.log(label,sha,bundle.outputFiles[0].text.length)
}
