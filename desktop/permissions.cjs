const allowed=new Set(['media','display-capture','fullscreen','clipboard-sanitized-write','speaker-selection']);
function configurePermissions(contents,origin){
  const session=contents.session;
  function permits(sender,permission,url,details){
    if(sender!==contents||contents.isDestroyed()||!allowed.has(permission)||!details.isMainFrame)return false;
    try{return new URL(url).origin===origin&&new URL(contents.getURL()).origin===origin}
    catch{return false}
  }
  session.setPermissionCheckHandler((sender,permission,url,details)=>permits(sender,permission,url,details));
  session.setPermissionRequestHandler((sender,permission,done,details)=>done(permits(sender,permission,details.requestingUrl,details)));
}
module.exports={configurePermissions};
