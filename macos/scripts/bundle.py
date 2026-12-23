from pathlib import Path
import plistlib,sys,shutil,json
metadata=json.loads(Path('package.json').read_text())
version=metadata['version']
app=Path(sys.argv[1])/'Contents'
title='PureTune Ultra'
bundle='com.lusiyuan666.puretune.ultra'
def modify(folder,**updates):
    target=folder/'Info.plist'
    props=plistlib.loads(target.read_bytes())
    for key in list(props):
        if key.endswith('UsageDescription') or key in ['ElectronAsarIntegrity','NSAppTransportSecurity']:
            props.pop(key)
    props.update(updates)
    target.write_bytes(plistlib.dumps(props))
    if (folder/'_CodeSignature').exists():
        shutil.rmtree(folder/'_CodeSignature')

for entry in (app/'Frameworks').glob('Electron Helper*.app'):
    old=entry.stem
    new=old.replace('Electron',title)
    folder=entry/'Contents'
    (folder/'MacOS'/old).rename(folder/'MacOS'/new)
    suffix=old.split('(')[-1].rstrip(')').lower() if '(' in old else 'main'
    modify(folder,CFBundleName=new,CFBundleExecutable=new,CFBundleIdentifier=bundle+'.helper.'+suffix)
    entry.rename(entry.with_name(new+'.app'))
(app/'MacOS/Electron').rename(app/'MacOS'/title)
modify(app,CFBundleName=title,CFBundleDisplayName=title,CFBundleExecutable=title,CFBundleIdentifier=bundle,
       CFBundleIconFile='App.icns',CFBundleVersion=version.split('-')[0]+'.'+str(metadata['macRevision']),CFBundleShortVersionString=version,
       LSApplicationCategoryType='public.app-category.music',CFBundleDevelopmentRegion='zh_CN',
       NSHumanReadableCopyright='© 2026 i-han9 · PureTune Ultra by lusiyuan666',
       NSMusicUsageDescription='播放你选择导入的音乐。',
       CFBundleDocumentTypes=[dict(CFBundleTypeName='音乐文件',CFBundleTypeRole='Viewer',LSHandlerRank='Alternate',
          CFBundleTypeExtensions='mp3 flac m4a m4b wav ogg aif aiff mp2 mp1 aac opus wma ncm'.split())])
