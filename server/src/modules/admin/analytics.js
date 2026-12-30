import {Order,OrderEvent} from '../orders/models.js';
import {Attempt} from '../payments/models.js';
import {Listing} from '../listings/models.js';
import {Report} from './models.js';

export async function dailyActivity(from,to,timezone) {
  const range={$gte:from,$lt:to};
  const metrics=[
    [Listing,'newListings','$createdAt'],[Order,'newOrders','$createdAt'],
    [Order,'completedOrders','$completedAt'],[Report,'newReports','$createdAt'],
    [Attempt,'testAcceptedCount','$verifiedAt',{acceptedForOrder:true}],
    [Attempt,'testAcceptedAmountMinor','$verifiedAt',{acceptedForOrder:true},'acceptedAmountMinor'],
    [Order,'offlineAcknowledgedCount',{$max:['$offline.buyerPaidAt','$offline.sellerReceivedAt']},{'offline.buyerPaidAt':{$type:'date'},'offline.sellerReceivedAt':{$type:'date'}}],
  ];
  const fmt=new Intl.DateTimeFormat('en-CA',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'});
  const key=date=>{const entries=Object.fromEntries(fmt.formatToParts(date).map(v=>[v.type,v.value]));return `${entries.year}-${entries.month}-${entries.day}`;};
  const date=new Date(`${key(from)}T00:00:00Z`),last=key(new Date(to.getTime()-1));
  const empty=()=>Object.fromEntries(metrics.map(([,metric])=>[metric,0]));
  const buckets=new Map();
  while(date.toISOString().slice(0,10)<=last){
    const day=date.toISOString().slice(0,10);
    buckets.set(day,{date:day,...empty()});date.setUTCDate(date.getUTCDate()+1);
  }
  await Promise.all(metrics.map(async([model,metric,at,filter={},amount])=>{
    const rows=await model.aggregate([{$match:filter},{$project:{at,value:amount?`$${amount}`:{$literal:1}}},{$match:{at:range}},{$group:{_id:{$dateToString:{date:'$at',format:'%Y-%m-%d',timezone}},sum:{$sum:'$value'}}}]);
    for(const row of rows){
      if(!buckets.has(row._id))buckets.set(row._id,{date:row._id,...empty()});
      buckets.get(row._id)[metric]=row.sum;
    }
  }));
  return [...buckets.values()].sort((a,b)=>a.date.localeCompare(b.date));
}
export const reviewEvents=(from,to)=>OrderEvent.countDocuments({createdAt:{$gte:from,$lt:to},eventType:{$in:['CHECKOUT_TEST_REVIEW_REQUIRED','WEBHOOK_TEST_REVIEW_REQUIRED','RECONCILIATION_TEST_REVIEW_REQUIRED']}});
