import { describe, it, expect } from "vitest";
import { parsePackageCsv, scanDecision, summarizeImport, trackingKey } from "../src/lib/inventory/csv";
const header="tracking_number,name,pmb,package_type,receipt_date\r\n";
describe("PMB import", () => {
  it("preserves tracking leading zeros and quoted names; ignores truly empty rows",()=>{
    const r=parsePackageCsv(header+'000123,"Doe, Jane",787,P,2026-12-12\r\n,,,,\r\n,Other,336,C,2026-12-12\r\n');
    expect(r.rows).toHaveLength(2); expect(r.empty).toBe(1); expect(r.rows[0].tracking_number).toBe("000123");
    expect(r.rows[0].name).toBe("Doe, Jane"); expect(r.rows[1].row).toBe(4);
    expect(r.rows[1].tracking_number).toBe("");
  });
  it("rejects missing headers and unclosed quotes",()=>{
    expect(()=>parsePackageCsv("tracking_number,name\n123,Joe")).toThrow();
    expect(()=>parsePackageCsv(header+'123,"unfinished')).toThrow();
  });
  it("keeps duplicate and invalid results separate",()=>{
    const {rows}=parsePackageCsv(header+"123,A,1,C,2026-12-12\n124,B,1,C,2026-12-12\n125,C,1,C,2026-12-12");
    const s=summarizeImport([{...rows[0],status:"imported",reason:""},{...rows[1],status:"duplicate",reason:"exists"},{...rows[2],status:"invalid",reason:"missing"}],139);
    expect([s.total,s.imported,s.duplicates.length,s.invalid.length,s.empty]).toEqual([3,1,1,1,139]);
  });
});
describe("PMB dispatch",()=>{
  it("accepts only pending individual packages and checks last scanned PMB",()=>{
    const a={id:"a",pmb:"787",state:"pending"}, b={id:"b",pmb:"787",state:"pending"}, c={id:"c",pmb:"336",state:"pending"};
    expect(scanDecision([],a)).toBe("add");expect(scanDecision([a],a)).toBe("duplicate");
    expect(scanDecision([a],b)).toBe("add");expect(scanDecision([a,b],c)).toBe("confirm");
    expect(scanDecision([a,b,c],{...a,id:"d",state:"dispatched"})).toBe("unavailable");
    expect(trackingKey(" 00 123 ")).toBe("00123");
  });
});
