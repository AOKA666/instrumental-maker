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
import {handleAuthStart} from "../backend/auth.mjs";
import {handlePayCheckout} from "../backend/pay.mjs";

Object.assign(env, {GOOGLE_CLIENT_ID:"mock", GOOGLE_CLIENT_SECRET:"mock"});
for (const cookie of ["", "shipsite_session=incomplete"]) {
  const url = "https://example.invalid/api/pay/checkout?plan=maker-annual";
  user.user_email = "";
  payload = null;
  const link = await handlePayCheckoutLink(new Request(url,{headers:{cookie}}),env);
  const start = new URL(link.headers.get("location"));
  assert.equal(start.pathname,"/api/auth/google/start");
  assert.equal(start.searchParams.get("next"),"/api/pay/checkout?plan=maker-annual");
  const auth = await handleAuthStart(new Request(start),env);
  assert.equal(new URL(auth.headers.get("location")).searchParams.get("prompt"),"select_account");
  const post = await handlePayCheckout(new Request(url,{
    method:"POST",headers:{cookie,"content-type":"application/json"},
    body:JSON.stringify({plan:"maker-annual"})
  }),env);
  assert.equal(post.status,401);
  assert.equal(payload,null);
}
console.log("Anonymous and incomplete sessions blocked");

import {handleAuthMe, handleLogout} from "../backend/auth.mjs";
user.user_email = "buyer@example.invalid";
let stored = user;
env.DB.prepare = sql => ({
  bind(){return this},
  async first(){return sql.includes("FROM shipsite_sessions") ? stored : null},
  async run(){if(sql.includes("DELETE FROM shipsite_sessions")) stored = null}
});
const headers = {cookie:"shipsite_session=test"};
const site = "https://example.invalid";
const me = () => handleAuthMe(new Request(site+"/api/auth/me",{headers}),env);
assert.equal((await me()).status,200);
const logout = await handleLogout(new Request(site+"/api/auth/logout",{method:"POST",headers}),env);
assert.match(logout.headers.get("set-cookie"),/Max-Age=0/);
assert.equal((await me()).status,401);
const retry = await handlePayCheckoutLink(new Request(site+"/api/pay/checkout?plan=maker",{headers}),env);
assert.equal(new URL(retry.headers.get("location")).pathname,"/api/auth/google/start");
assert.equal(payload,null);
console.log("Logged-out session blocked");
