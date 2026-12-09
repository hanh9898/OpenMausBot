// @vitest-environment happy-dom
import type { Window, Document, Element as BrowserElement } from "happy-dom";
declare const document: Document;
declare const window: Window;
declare const Element: { prototype: BrowserElement };
import { describe, expect, it, vi } from "vitest";
import { sampleAssertions, sampleExpression, verifyBatch, validateAssertions, type VerificationSample } from "./verify.ts";

const pass: VerificationSample = { sensitive: false, results: [{index:1,status:"PASS",actual:true},{index:2,status:"PASS",actual:true}] };
const partial: VerificationSample = { sensitive: false, results: [{index:1,status:"PASS",actual:true},{index:2,status:"FAIL",actual:false}] };
const other: VerificationSample = { sensitive: false, results: [{index:1,status:"FAIL",actual:false},{index:2,status:"PASS",actual:true}] };
const clock = () => { let time=0; return {now:()=>time,wait:async (ms:number)=>{time+=ms;}}; };
describe("deterministic verification", () => {
  it("checks all expectations in one DOM sample and does not expose input values", () => {
    document.body.innerHTML = '<button id="save" disabled>Save</button><input id="name" value="Ada"><ul><li>Alpha</li><li>Beta</li></ul>';
    vi.spyOn(Element.prototype,"getClientRects").mockReturnValue([{width:10,height:10}] as never);
    try {
      const assertions = [{selector:"#save",check:"disabled"},{selector:"#name",check:"value",expected:"Ada"},{selector:"li",check:"count",count:2},{selector:"li",check:"ordered_text",ordered:["Alpha","Beta"]}] as const;
      const input = assertions.map(a=>({...a,...("ordered" in a?{ordered:[...a.ordered]}:{})})) as Parameters<typeof sampleAssertions>[0];
      expect(validateAssertions(input)).toBeNull();
      const sample = sampleAssertions(input);
      expect(sample.results.map(r=>r.status)).toEqual(["PASS","PASS","PASS","PASS"]);
      expect(JSON.stringify(sample)).not.toContain("Ada");
      expect(sampleExpression(input)).toContain("querySelectorAll");
      expect(window.eval(sampleExpression(input))).toEqual(sample);
      expect(sampleAssertions([{selector:"#name",check:"value",expected:"wrong"}]).results[0]).toMatchObject({status:"FAIL",actual:"does not match"});
    } finally { vi.restoreAllMocks(); document.body.innerHTML=""; }
  });
  it("refuses sensitive test pages", () => {
    document.body.innerHTML='<input type="password" value="secret">';
    expect(sampleAssertions([{selector:"input",check:"value",expected:"secret"}])).toEqual({sensitive:true,results:[]});
    document.body.innerHTML="";
  });
  it("refuses uninspectable frames and password fields in open shadow roots", () => {
    document.body.innerHTML = "<iframe></iframe>";
    expect(sampleAssertions([]).sensitive).toBe(true);
    document.body.innerHTML = "<div></div>";
    document.body.firstElementChild!.attachShadow({ mode: "open" }).innerHTML = '<input type="password">';
    expect(sampleAssertions([]).sensitive).toBe(true);
    document.body.innerHTML = "";
  });
  it("requires all assertions to hold together, not at separate times",async()=>{
    const sample=vi.fn().mockResolvedValueOnce(partial).mockResolvedValueOnce(other).mockResolvedValue(partial);
    const result=await verifyBatch({sample,timeoutMs:250,...clock()});
    expect(result.status).toBe("FAIL");
  });
  it("waits for the delayed state, captures once, and rechecks before saving a compact evidence ID",async()=>{
    const sample=vi.fn().mockResolvedValueOnce(partial).mockResolvedValue(pass);
    const capture=vi.fn().mockResolvedValue({data:Buffer.from("fixture"),capturedAtMs:1200});
    const save=vi.fn().mockReturnValue("/test/evidence.png");
    const result=await verifyBatch({sample,capture,save,timeoutMs:500,...clock()});
    expect(result.status).toBe("PASS"); expect(capture).toHaveBeenCalledOnce(); expect(save).toHaveBeenCalledOnce();
    expect(result.evidence).toMatchObject({path:"/test/evidence.png",frameId:expect.stringMatching(/^[a-f0-9]{20}$/),capturedAtMs:1200});
  });
  it("discards mismatched screenshot rather than labeling it verified",async()=>{
    const sample=vi.fn().mockResolvedValueOnce(pass).mockResolvedValueOnce(pass).mockResolvedValue(partial);
    const save=vi.fn();
    const result=await verifyBatch({sample,capture:async()=>({data:Buffer.from("fixture"),capturedAtMs:1}),save,timeoutMs:500,...clock()});
    expect(result.status).toBe("FAIL"); expect(result.evidence).toBeNull(); expect(save).not.toHaveBeenCalled();
  });
  it("keeps stable assertion status separate from a capture failure",async()=>{
    const result=await verifyBatch({sample:async()=>pass,capture:async()=>{throw new Error("capture")},save:vi.fn(),timeoutMs:500,...clock()});
    expect(result.status).toBe("PASS"); expect(result.evidence).toBeNull(); expect(result.evidenceStatus).toBe("capture failed");
  });
  it("does not claim a transient pass at the timeout is stable",async()=>{
    const sample=vi.fn().mockResolvedValueOnce(partial).mockResolvedValueOnce(pass);
    const result=await verifyBatch({sample,timeoutMs:100,...clock()});
    expect(result.status).toBe("FAIL");
  });
});
