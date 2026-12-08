import { XMLBuilder, XMLParser } from "fast-xml-parser";

function findXmlNode(xml: any[], nodeName: string): any {
    const result = [];
    for (const i of xml) {
        if (getXmlNodeName(i) === nodeName) {
            result.push(i);
            break;
        }
    }
    return result;
}

function renameXmlNode(node: any, name: string) {
    const oldName = getXmlNodeName(node);
    if (!oldName) {
        return;
    }
    node[name] = node[oldName];
    delete node[oldName];
}

function getXmlNodeName(node: any): string | null {
    for (const k of Object.getOwnPropertyNames(node)) {
        if (k === ":@") {
            continue;
        }
        return k;
    }
    return null;
}

function getXmlChildren(node: any): any[] {
    const name = getXmlNodeName(node);
    if (!name || name?.startsWith("#")) {
        return []
    }
    return node[name];
}

function visitXmlNodes(node: any, callback: (node: any) => void) {
    callback(node);
    for (const child of getXmlChildren(node)) {
        visitXmlNodes(child, callback);
    }
}

export function bmlToXHTMLFXP(data: string, cProfile: boolean): string {
    const opts = {
        ignoreAttributes: false,
        attributeNamePrefix: "@_",
        preserveOrder: true,
        cdataPropName: "#cdata",
        trimValues: false,
        parseTagValue: false,
    };
    const parser = new XMLParser(opts);
    const parsed = parser.parse(data);
    const bmlRoot = findXmlNode(parsed, "bml")[0] ?? findXmlNode(parsed, "html")[0];
    if (bmlRoot == null) {
        return "";
    }
    const htmlChildren = bmlRoot["bml"] ?? bmlRoot["html"];
    if (htmlChildren == null) {
        return "";
    }
    visitXmlNodes(bmlRoot, (node) => {
        const children = getXmlChildren(node);
        const nodeName = getXmlNodeName(node);
        for (let i = 0; i < children.length; i++) {
            const c: { "#text": string } | {} = children[i];
            const prev = i > 0 ? getXmlNodeName(children[i - 1]) : "";
            const next = i + 1 < children.length ? getXmlNodeName(children[i + 1]) : "";
            // STD-B24 第二分冊(2/2) 第二編 付属2 5.3.2参照
            if ("#text" in c) {
                // STD-B24 第二分冊(2/2) 付属4 5.3.2 p, span, a以外も付属2 5.3.2と同様の処理
                // STD-B24 第二分冊(2/2) 付属4 5.3.3 pre要素はxml:space="preserve"
                // TR-B14 第三分冊 7.7.3 表7-5 注3 textareaもpreと同様
                if (cProfile && (nodeName === "pre" || nodeName === "textarea")) {
                    if (prev == "") {
                        c["#text"] = c["#text"].replace(/^([ \t\n\r]+)/g, "");
                    }
                    if (next == "") {
                        c["#text"] = c["#text"].replace(/([ \t\n\r]+)$/g, "");
                    }
                    continue;
                }
                if ((prev === "span" || prev === "a") && nodeName === "p") {
                    c["#text"] = c["#text"].replace(/^([ \t\n\r]+)/g, " ");
                    if ((next === "span" || next === "a" || next === "br") && nodeName === "p") {
                        c["#text"] = c["#text"].replace(/([ \t\n\r]+)$/g, " ");
                        c["#text"] = c["#text"].replace(/([\u0100-\uffff])[ \t\n\r]+(?=[\u0100-\uffff])/g, (_, group1: string) => group1);
                    }
                } else if ((next === "span" || next === "a" || next === "br") && nodeName === "p") {
                    c["#text"] = c["#text"].replace(/([ \t\n\r]+)$/g, " ");
                    c["#text"] = c["#text"].replace(/^([ \t\n\r]+)|([\u0100-\uffff])[ \t\n\r]+(?=[\u0100-\uffff])/g, (_, _group1, group2: string | undefined) => (group2 ?? ""));
                } else {
                    // 制御符号は0x20, 0x0d, 0x0a, 0x09のみ
                    // 2バイト文字と2バイト文字との間の制御符号は削除する
                    c["#text"] = c["#text"].replace(/^([ \t\n\r]+)|([ \t\n\r]+)$|([\u0100-\uffff])[ \t\n\r]+(?=[\u0100-\uffff])/g, (_, _group1, _group2, group3: string | undefined) => (group3 ?? ""));
                }
                // 制御符号のみの文字列に対してはテキストノードは生成しない
                c["#text"] = c["#text"].replace(/^[ \t\n\r]$/, "");
            }
        }
        if (nodeName == "bml:beitem") {
            // Cプロファイル
            renameXmlNode(node, "beitem");
        } else if (nodeName == "bml:bevent") {
            // Cプロファイル
            renameXmlNode(node, "bevent");
        } else if (nodeName == "script") {
            renameXmlNode(node, "arib-script");
        } else if (nodeName == "style") {
            renameXmlNode(node, "arib-style");
        } else if (nodeName == "link") {
            renameXmlNode(node, "arib-link");
        } else if (nodeName == "iframe" || nodeName == "embed") {
            renameXmlNode(node, "arib-" + nodeName);
        }
        if (nodeName === "a" && node[":@"] != null) {
            if (node[":@"]["@_href"] != null) {
                node[":@"]["@_bml-href"] = node[":@"]["@_href"];
                delete node[":@"]["@_href"];
            }
        }
        // Cプロファイル
        if (node[":@"] != null) {
            for (const a of Object.getOwnPropertyNames(node[":@"])) {
                if (a.startsWith("@_bml:")) {
                    node[":@"]["@_" + a.substring("@_bml:".length)] = node[":@"][a];
                    delete node[":@"][a];
                } else if (a.startsWith("@_xml:")) {
                    /* xml:space */
                    node[":@"]["@_xml-" + a.substring("@_xml:".length)] = node[":@"][a];
                    delete node[":@"][a];
                }
            }
        }
        if (nodeName == "object" && node[":@"] != null) {
            node[":@"]["@_arib-type"] = node[":@"]["@_type"];
            delete node[":@"]["@_type"];
            if (node[":@"]["@_data"]) {
                const data = node[":@"]["@_data"];
                node[":@"]["@_arib-data"] = data;
                delete node[":@"]["@_data"];
            }
        }
        if (nodeName == "img" && node[":@"] != null) {
            node[":@"]["@_arib-src"] = node[":@"]["@_src"];
            delete node[":@"]["@_src"];
        }
        if (node[":@"] != null) {
            const bmlEventAttributes = new Set([
                "onload", "onunload", "onclick", "onfocus", "onblur", "onkeydown", "onkeyup", "onchange",
            ]);
            for (const attr of Object.getOwnPropertyNames(node[":@"])) {
                if (!attr.startsWith("@_")) {
                    continue;
                }
                const lowerName = attr.substring(2).toLowerCase();
                if (lowerName === "onoccur") {
                    continue;
                }
                if (lowerName.startsWith("on")) {
                    const value = node[":@"][attr];
                    delete node[":@"][attr];
                    if (bmlEventAttributes.has(lowerName)) {
                        node[":@"]["@_arib-" + lowerName] = value;
                    }
                }
            }
        }
    });
    const builder = new XMLBuilder(opts);
    return builder.build(htmlChildren);
}
