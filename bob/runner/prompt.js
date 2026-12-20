// Keep drawing tools available without turning ordinary greetings into drawing tasks.
export function imageHint(prompt) {
  if (
    !/\b(?:draw\w*|images?|pictures?|photos?|sketch\w*|art|paint\w*|portraits?|illustrat\w*|render\w*|diagrams?|graphs?|charts?|plots?|plotting|visuali[sz]\w*|png|logos?|wallpapers?|sprites?|cartoons?|memes?|posters?|doodle\w*)\b/i.test(
      prompt,
    )
  )
    return ''
  return 'If the current request calls for an image, save up to two PNGs (1280x1280, 512 KiB each) to $BOB_IMAGES for inline display. Node has const c=require("/opt/draw.cjs")(640,480,"#ffffff") with pixel(x,y,color), rect(x,y,w,h,color), circle(x,y,r,color), line(x,y,x2,y2,color,width), save("image.png"). Colors are hex or RGB. Include a short caption.\n\n'
}
