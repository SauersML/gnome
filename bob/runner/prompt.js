// Plain conversation gets no drawing example. The previous guest's words are
// not a request to draw unless this turn refers back to that picture.
const visual =
  /\b(?:draw(?:s|ing|ings|n)?|redraw|images?|imgs?|pics?|piccies|pix|fotos?|pictures?|photos?|photographs?|snapshots?|selfies?|avatars?|sketch\w*|art(?:work)?|paint\w*|portraits?|illustrat\w*|render\w*|diagrams?|graphs?|charts?|plots?|plotting|visuali[sz]\w*|pngs?|logos?|wallpapers?|sprites?|cartoons?|memes?|posters?|doodle\w*|icons?|landscapes?|postcards?|artworks?)\b|\b(?:show|send) (?:me |us )?(?:(?:your|ur) (?:face|look)|(?:a|an|the) (?:flower|rose|sunflower|illustration|drawing))\b|what (?:do|would) (?:you|u) look like/i
export function imageHint(prompt, history = []) {
  const followup =
    /\b(?:again|another|redraw|make (?:it|that|the|one)|change (?:it|that)|do it|do another|try that|show it|send it|one more)\b/i.test(
      prompt,
    ) && visual.test(history.at(-1)?.prompt || '')
  if (!visual.test(prompt) && !followup) return ''
  const subject =
    /\b(?:your|ur) (?:face|selfie)|\bselfie|what (?:do|would) (?:you|u) look like/i.test(prompt)
      ? 'Illustrated robot avatar for Bob, a cheerful coding assistant. A fictional mascot with expressive eyes.'
      : ''
  const reference = followup ? history.at(-1)?.prompt.slice(-350) : ''
  return `Please write JSON data for my 512 x 512 canvas component. It will be rendered by the application in $BOB_IMAGES. The following is the design brief from the public chat:
${JSON.stringify({ subject, guest: prompt, reference })}

The component accepts {"caption":"a short description","background":"#ffffff","shapes":[...]}. Each shape is an array. Coordinates start at top left. Use six-digit hex color strings. The supported primitives are:
["ellipse",cx,cy,rx,ry,clockwiseDegrees,"#rrggbb"]
["circle",cx,cy,r,"#rrggbb"]
["rect",left,top,width,height,"#rrggbb"]
["line",x1,y1,x2,y2,width,"#rrggbb"]
["ring",cx,cy,distanceFromCenter,petalRadiusAlongSpoke,petalRadiusAcrossSpoke,count,rotationDegrees,"#rrggbb"] repeats ellipses radially.
Use 8 to 22 layers for outlines, contrasting colors, shadows and details. Please provide the JSON text in your reply. For multiple guest messages the caption may also answer the other questions. If the guest is asking a question with no illustration requested, a regular text answer is fine.`
}
