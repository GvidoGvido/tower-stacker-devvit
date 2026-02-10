import { GoogleGenAI, Type } from "@google/genai";
import { ShapeData } from "../types";

const shapeSchema = {
  type: Type.OBJECT,
  properties: {
    parts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          type: {
            type: Type.STRING,
            description: "One of: 'box', 'sphere', 'cylinder', 'cone', 'torus'"
          },
          args: {
            type: Type.ARRAY,
            items: { type: Type.NUMBER },
            description: "Geometry args: box=[w,h,d], sphere=[radius,wSeg,hSeg], cylinder=[rTop,rBot,h,seg], cone=[r,h,seg], torus=[r,tube,rSeg,tSeg]"
          },
          position: {
            type: Type.ARRAY,
            items: { type: Type.NUMBER },
            description: "Local offset [x, y, z] from object center. Keep bottom of object near y=0."
          },
          rotation: {
            type: Type.ARRAY,
            items: { type: Type.NUMBER },
            description: "Rotation [x, y, z] in radians"
          },
          color: {
            type: Type.STRING,
            description: "Vibrant PS2-era hex color. Use pinks (#ff69b4, #ff1493), cyans (#00ffff), purples (#9b59b6), magentas (#ff00ff), yellows (#ffff00)."
          }
        },
        required: ["type", "args", "position", "rotation", "color"]
      }
    },
    creativityScore: {
      type: Type.NUMBER,
      description: "Rate the creativity of the prompt from 1 to 100. Be generous for weird/fun ideas."
    },
    funFact: {
      type: Type.STRING,
      description: "A funny, short Katamari Damacy-style quip about this object (quirky, absurd, Japanese game humor)."
    }
  },
  required: ["parts", "creativityScore", "funFact"]
};

export async function generateObjectFromPrompt(prompt: string): Promise<{ parts: ShapeData[], creativityScore: number, funFact: string }> {
  try {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || process.env.API_KEY });
    const response = await ai.models.generateContent({
      model: 'gemini-3-pro-preview',
      contents: `Convert "${prompt}" into a stackable 3D object using 3-5 primitives (box/sphere/cylinder/cone/torus). Blocky PS2 style, 2-4 units size, flat bottom near y=0, vibrant pink/cyan/purple/yellow colors.`,
      config: {
        responseMimeType: "application/json",
        responseSchema: shapeSchema,
      },
    });

    const result = JSON.parse(response.text || '{}');

    // Validate parts
    if (!result.parts || !Array.isArray(result.parts) || result.parts.length === 0) {
      throw new Error("Invalid response: no parts");
    }

    const validTypes = ['box', 'sphere', 'cylinder', 'cone', 'torus'];
    result.parts = result.parts
      .filter((part: any) => {
        if (!validTypes.includes(part.type)) return false;
        if (!Array.isArray(part.args) || part.args.length === 0) return false;
        if (part.args.some((a: any) => typeof a !== 'number' || isNaN(a))) return false;
        if (!Array.isArray(part.position) || part.position.length !== 3) return false;
        if (!Array.isArray(part.rotation) || part.rotation.length !== 3) return false;
        return true;
      })
      .map((part: any) => ({
        ...part,
        // Clamp dimensions to sane range
        args: part.args.map((v: number) => Math.max(0.1, Math.min(5, Math.abs(v)))),
        position: part.position.map((v: number) => Math.max(-4, Math.min(4, v))) as [number, number, number],
      }));

    if (result.parts.length === 0) {
      throw new Error("No valid parts after validation");
    }

    return {
      parts: result.parts,
      creativityScore: Math.min(100, Math.max(1, result.creativityScore || 50)),
      funFact: result.funFact || "The cosmos delivers another mysterious artifact!"
    };
  } catch (error) {
    console.error("Gemini Error:", error);
    const colors = ['#ff00ff', '#00ffff', '#ff69b4', '#9b59b6', '#ffff00', '#00ff88'];
    const pick = () => colors[Math.floor(Math.random() * colors.length)];
    return {
      parts: [
        { type: 'box', args: [2, 1.5, 2], position: [0, 0.75, 0], rotation: [0, 0, 0], color: pick() },
        { type: 'sphere', args: [0.7, 8, 8], position: [0, 2, 0], rotation: [0, 0, 0], color: pick() },
      ],
      creativityScore: 10,
      funFact: "Gemini got confused! Here's a mystery shape. Very avant-garde!"
    };
  }
}

// Generate a random initial figure without calling the API
export function generateRandomInitialFigure(): { parts: ShapeData[], name: string } {
  const figures = [
    {
      name: "The Cosmic Pedestal",
      parts: [
        { type: 'box' as const, args: [3.5, 0.6, 3.5], position: [0, 0.3, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], color: '#9b59b6' },
        { type: 'box' as const, args: [2.5, 0.4, 2.5], position: [0, 0.8, 0] as [number, number, number], rotation: [0, 0.3, 0] as [number, number, number], color: '#ff69b4' },
        { type: 'cylinder' as const, args: [0.3, 0.3, 0.8, 6], position: [-1, 1.4, -1] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], color: '#00ffff' },
        { type: 'cylinder' as const, args: [0.3, 0.3, 0.8, 6], position: [1, 1.4, 1] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], color: '#ffff00' },
        { type: 'sphere' as const, args: [0.35, 6, 6], position: [-1, 2, -1] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], color: '#ff00ff' },
        { type: 'sphere' as const, args: [0.35, 6, 6], position: [1, 2, 1] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], color: '#00ff88' },
      ]
    },
    {
      name: "The Funky Altar",
      parts: [
        { type: 'box' as const, args: [4, 0.5, 4], position: [0, 0.25, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], color: '#ff1493' },
        { type: 'cylinder' as const, args: [1.5, 1.8, 1.2, 8], position: [0, 1.1, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], color: '#8b5cf6' },
        { type: 'box' as const, args: [3, 0.3, 3], position: [0, 1.85, 0] as [number, number, number], rotation: [0, 0.4, 0] as [number, number, number], color: '#f472b6' },
        { type: 'cone' as const, args: [0.4, 1, 6], position: [-1.2, 2.5, -1.2] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], color: '#00ffff' },
        { type: 'cone' as const, args: [0.4, 1, 6], position: [1.2, 2.5, 1.2] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], color: '#facc15' },
      ]
    },
    {
      name: "The Wobbly Monument",
      parts: [
        { type: 'cylinder' as const, args: [2, 2, 0.8, 8], position: [0, 0.4, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], color: '#c084fc' },
        { type: 'box' as const, args: [2.8, 1, 2.8], position: [0, 1.4, 0] as [number, number, number], rotation: [0, 0.5, 0] as [number, number, number], color: '#fb7185' },
        { type: 'sphere' as const, args: [1.2, 8, 8], position: [0, 2.5, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], color: '#ff00ff' },
        { type: 'torus' as const, args: [0.8, 0.2, 8, 16], position: [0, 2.5, 0] as [number, number, number], rotation: [1.57, 0, 0] as [number, number, number], color: '#00ffff' },
      ]
    },
    {
      name: "The Royal Cube",
      parts: [
        { type: 'box' as const, args: [3, 0.4, 3], position: [0, 0.2, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], color: '#e879f9' },
        { type: 'box' as const, args: [2, 2, 2], position: [0, 1.4, 0] as [number, number, number], rotation: [0, 0.78, 0] as [number, number, number], color: '#a855f7' },
        { type: 'sphere' as const, args: [0.5, 6, 6], position: [0, 2.9, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], color: '#fbbf24' },
        { type: 'cone' as const, args: [0.3, 0.6, 4], position: [0, 3.5, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], color: '#f43f5e' },
      ]
    }
  ];

  return figures[Math.floor(Math.random() * figures.length)];
}
