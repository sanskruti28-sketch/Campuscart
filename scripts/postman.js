import { readFile, writeFile } from 'node:fs/promises';

// Build the collection from the handoff so routes cannot disappear silently as examples evolve.
const api = await readFile('docs/architecture/API_SPECIFICATION.md','utf8');
const routes = [...api.matchAll(/^\| (GET|POST|PATCH|PUT|DELETE) (\/[\w:/-]+) \| ([^|]+) \| ([^|]+) \|/gm)].map(([,method,path,access,description])=>({method,path,access,description}));
for(const [method,path] of [
  ['GET','/media/listings/:listingId/images/:imagePublicIdEncoded'],['GET','/media/orders/:orderId/image'],['GET','/media/users/:userId/avatar'],
  ['GET','/admin/reports/:reportId/media/:imagePublicIdEncoded'],['GET','/admin/payment-events'],['GET','/admin/payment-events/:eventId'],['POST','/admin/payment-events/:eventId/reconcile'],
  ['GET','/admin/categories'],['POST','/admin/categories'],['PATCH','/admin/categories/:categoryId']
])routes.push({method,path,access:'',description:'See the integration, administration and roadmap refinements.'});
const examples={
  register:{name:'Synthetic Student',email:'{{email}}',password:'{{password}}',passwordConfirmation:'{{password}}',acceptTerms:true},
  'verify-email':{token:'{{challenge}}',password:'{{password}}'},'resend-verification':{email:'{{email}}'},login:{email:'{{email}}',password:'{{password}}'},'forgot-password':{email:'{{email}}'},
  'reset-password':{token:'{{challenge}}',password:'{{newPassword}}',passwordConfirmation:'{{newPassword}}'},'change-password':{currentPassword:'{{password}}',password:'{{newPassword}}',passwordConfirmation:'{{newPassword}}'},
  me:{name:'Synthetic Student',profile:{department:'Engineering'},contact:{emailContactEnabled:false,whatsappEnabled:false}},listings:{title:'Used textbook',priceMinor:35000,description:'Synthetic test listing',categoryId:'{{categoryId}}',condition:'GOOD'},
  ':listingId':{expectedVersion:'{{version}}',title:'Revised textbook listing'},'image-order':{expectedVersion:'{{version}}',imagePublicIds:['{{publicId}}']},submit:{expectedVersion:'{{version}}'},
  approve:{expectedVersion:'{{version}}',contentRevision:'{{revision}}'},reject:{expectedVersion:'{{version}}',contentRevision:'{{revision}}',reason:'Please revise the description.'},remove:{expectedVersion:'{{version}}',reason:'Closed-test moderation.'},
  orders:{listingId:'{{listingId}}',expectedPriceMinor:35000,expectedContentRevision:'{{revision}}',paymentMethod:'OFFLINE'},'request-review':{reasonCode:'ORDER_DISPUTE',description:'Handoff needs review.'},
  dismissed:{reason:'DISMISSED'},verify:{razorpay_order_id:'{{providerOrderId}}',razorpay_payment_id:'{{providerPaymentId}}',razorpay_signature:'{{checkoutSignature}}'},
  conversations:{listingId:'{{listingId}}'},messages:{clientMessageId:'{{messageRetryId}}',body:'Is the textbook available?'},read:{lastReadMessageId:'{{messageId}}'},
  reports:{targetType:'LISTING',targetId:'{{listingId}}',reasonCode:'OTHER',description:'Closed test report.'},
  suspend:{reasonCode:'POLICY_REVIEW',reason:'Closed-test scenario.'},restore:{reason:'Eligibility reviewed.'},claim:{expectedVersion:'{{version}}'},resolve:{expectedVersion:'{{version}}',resolutionCode:'GUIDANCE',resolutionNotes:'Review complete.'},dismiss:{expectedVersion:'{{version}}',reason:'Not established.'},
  'remove-message':{expectedVersion:'{{version}}',reason:'Policy review.'},reconcile:{reason:'Check trusted provider state.'},'resolve-review':{expectedVersion:'{{version}}',decision:'CANCEL_ORDER',reason:'Documented safe non-fulfillment.'},
  categories:{slug:'art-supplies',name:'Art supplies',sortOrder:4,enabled:true,reason:'Catalog review.'},':categoryId':{name:'Art supplies',sortOrder:4,enabled:false,expectedVersion:'{{version}}',reason:'Catalog review.'},
};
const groups=new Map();
for(const {method,path,description,access} of routes){
  const group=path.split('/')[1],last=path.split('/').pop();
  const header=[];
  let url='{{baseUrl}}'+path.replace(/:(\w+)/g,'{{$1}}');
  if(path==='/me/orders')url+='?side=buying';
  if(method==='DELETE'&&path.startsWith('/listings/'))url+='?expectedVersion={{version}}';
  const req={method,url,header,description};
  const publicRoute=access.trim()==='P'||group==='auth'||group==='health'||group==='webhooks';
  if(!publicRoute)header.push({key:'Authorization',value:'Bearer {{accessToken}}'});
  if(['POST','PUT','PATCH'].includes(method)){
    if(group!=='auth'&&group!=='webhooks')header.push({key:'Idempotency-Key',value:'{{retryKey}}'});
    if(['login','refresh','logout'].includes(last))header.push({key:'Origin',value:'{{origin}}'},{key:'X-CSRF-Protection',value:'1'});
    if((last==='images'||last==='avatar')&&method!=='DELETE'){
      req.body={mode:'formdata',formdata:[{key:'image',type:'file',src:[]},...(last==='images'?[{key:'expectedVersion',type:'text',value:'{{version}}'}]:[])]};
    }else{
      header.push({key:'Content-Type',value:'application/json'});
      const body=path.includes('/wishlist/')||path.includes('/notifications/')?{}:examples[last]??{};
      req.body={mode:'raw',raw:group==='webhooks'?'{{signedFixtureBody}}':JSON.stringify(body,null,2).replaceAll(/"{{(version|revision)}}"/g,'{{$1}}')};
      if(group==='webhooks')header.push({key:'X-Razorpay-Signature',value:'{{webhookFixtureSignature}}'});
    }
  }
  const item={name:`${method} ${path}`,request:req};
  if(['login','refresh'].includes(last))item.event=[{listen:'test',script:{type:'text/javascript',exec:["if (pm.response.code === 200) pm.environment.set('accessToken', pm.response.json().data.accessToken);"]}}];
  if(!groups.has(group))groups.set(group,[]);groups.get(group).push(item);
}
await writeFile('postman/Campus Cart.postman_collection.json',JSON.stringify({info:{name:'Campus Cart — closed test API',schema:'https://schema.getpostman.com/json/collection/v2.1.0/collection.json'},item:[...groups].map(([name,item])=>({name,item}))},null,2)+'\n');
const all=JSON.stringify([...groups.values()]);
const keys=[...new Set([...all.matchAll(/{{(\w+)}}/g)].map(m=>m[1]))].sort();
await writeFile('postman/local.postman_environment.json',JSON.stringify({name:'Campus Cart local',_postman_variable_scope:'environment',values:keys.map(key=>({key,enabled:true,type:/password|signature|token|challenge/i.test(key)?'secret':'default',value:({baseUrl:'http://127.0.0.1:4000/api/v1',origin:'http://127.0.0.1:5173',version:'0',revision:'1'})[key]??''}))},null,2)+'\n');
console.log(`${routes.length} Postman requests generated.`);
