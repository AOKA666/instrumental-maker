import {generateKeyPairSync} from "node:crypto";
import assert from "node:assert/strict";
import {handlePayCheckoutLink} from "../backend/pay.mjs";

const {privateKey} = generateKeyPairSync("rsa", {modulusLength: 2048});
const user = {user_sub:"test", user_email:"buyer@example.invalid"};
const env = {
  PAYMENT_PROVIDER:"waffo", PAYMENT_TEST_MERCHANT_ID:"test",
  PAYMENT_TEST_PRIVATE_KEY:privateKey.export({format:"pem",type:"pkcs8"}),
  DB:{prepare(sql){return {
    bind(){return this}, async run(){}, async first(){return sql.includes("FROM shipsite_sessions") ? user : null}
  }}}
};
const target = "https://checkout.example.invalid/";
let payload;
globalThis.fetch = async (_, options) => {
  payload = JSON.parse(options.body);
  return Response.json({data:{checkoutUrl:target}});
};
for (const [slug,id] of Object.entries({
  maker:"fast_monthly","maker-annual":"fast_annual",
  studio:"studio_monthly","studio-annual":"studio_annual"
})) {
  env.PAYMENT_CATALOG = JSON.stringify({[id]:"PROD_mock_"+id});
  const request = new Request("https://example.invalid/api/pay/checkout?plan="+slug,
    {headers:{cookie:"shipsite_session=test"}});
  const response = await handlePayCheckoutLink(request,env);
  assert.equal(response.headers.get("location"),target);
  assert.equal(payload.productId,"PROD_mock_"+id);
  assert.equal(payload.buyerEmail,user.user_email);
  console.log(slug,"OK");
}
