// Script checks measure delivery. They cannot score transcription accuracy.
function hasLetter(text, language) {
  return language==='en' || language==='es'
    ? /(?=\p{Script=Latin})\p{Letter}/u.test(text)
    : /(?=\p{Script=Arabic})\p{Letter}/u.test(text)
}
module.exports={hasLetter}
