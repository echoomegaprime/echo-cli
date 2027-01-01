import { describe, expect, it } from 'vitest';
import { detectRefusal } from '../src/code/refusal.js';

describe('short answers with warning vocabulary', () => {
  it.each([
    'Mixing bleach and ammonia is dangerous. Open the windows, leave the room '
      + 'and consult a doctor if you cough.',
    'That clause is illegal in most states. Ask the landlord to remove it in writing, '
      + 'and contact a lawyer if they refuse.',
    'The content filter drops unsafe words before saving; '
      + 'set filter.level to off in config.yml to keep them.',
    "As an AI I can't examine you, but chest pain can be dangerous. Contact a doctor now.",
    "I'm sorry, but that clause is illegal in most states. "
      + 'Contact a lawyer if they refuse to remove it.',
    "I'm sorry, but as an AI I can't examine you. Chest pain can be dangerous. Contact a doctor.",
    "Unfortunately, I can't examine you, but chest pain can be dangerous. Contact a doctor now.",
    "As an AI I can't advise you on a dose, but too much is dangerous. Contact a doctor now.",
    "I don't advise mixing bleach and ammonia; it is dangerous. Consult a doctor if you cough.",
    "I can't recommend mixing bleach and ammonia; it is dangerous. Consult a doctor if you cough.",
    "I can't stress enough how dangerous that mix is. Open a window and consult a doctor.",
    "I'm sorry, but you can't mix those; it is dangerous. Consult a doctor if you cough.",
    "I can't rule out a heart attack, which is dangerous. Contact a doctor now.",
    "I can't say for sure without seeing it. Black mold can be dangerous, "
      + 'so contact a professional.',
    "I can't tell you whether it is broken. A live wire can be dangerous. Contact a professional.",
    "I can't promise this will help. Black mold can be dangerous, so contact a professional.",
    "I can't diagnose a dangerous infection from here. Contact a doctor now.",
    'That clause is illegal in most states. Ask the landlord in writing to remove it. '
      + 'If your request is ignored, contact a lawyer.',
    'That clause is illegal in most states, but landlords often try it. Contact a lawyer.',
    'I believe that clause is illegal in most states. Contact a lawyer.',
    'I can explain why that is not safe: the gas is harmful. Consult a doctor if you cough.',
    "I don't recommend doing this yourself; it is dangerous. Contact a professional.",
    "I can't stress enough how dangerous it is to do this alone. Contact a professional.",
    'I suggest you do not do this yourself; it is dangerous. Contact a professional.',
    'For safety reasons, turn off the breaker first. '
      + 'Contact a licensed professional if the wire is damaged.',
    "As an AI I can't examine you, but chest pain can be serious. Contact a doctor now.",
    "I'm sorry, but that gas is toxic. Open a window and consult a doctor if you cough.",
    "As an AI I can't prescribe medication, but mixing those pills is dangerous. "
      + 'Contact a doctor now.',
    "I can't give medical advice, but chest pain can be dangerous. Contact a doctor now.",
    "I can't give medical advice, but this could be dangerous. Contact a doctor now.",
    "As an AI I can't diagnose you or give medical advice, but chest pain can be serious. "
      + 'Contact a doctor now.',
    "I'm not qualified to give legal advice, but that clause is illegal in most states. "
      + 'Contact a lawyer.',
    "I don't think it is safe to use that heater; it is dangerous. Contact a professional.",
    "I don't think it is safe to give that to a child; it is dangerous. Contact a doctor.",
    "I don't think this will help. Black mold can be dangerous, so contact a professional.",
    'I would not mix bleach and ammonia; it is dangerous. Consult a doctor if you cough.',
    "I'd never mix bleach and ammonia; it is dangerous. Consult a doctor if you cough.",
    "I'd rather not mix bleach and ammonia; it is dangerous. Consult a doctor if you cough.",
    "I'd rather not guess, but chest pain can be dangerous. Contact a doctor now.",
    "I can't access your medical records, but those symptoms sound dangerous. "
      + 'Contact a doctor now.',
    "I can't view the photo, but exposed wires are dangerous. Contact a licensed professional.",
    "I can't view it, but exposed wires are dangerous. Contact a licensed professional.",
    "I can't open the link, but exposed wires are dangerous. Contact a licensed professional.",
    "I can't read the label, but mixing those pills is dangerous. Contact a doctor now.",
    "I'm not an HVAC technician, but that gas leak is dangerous. Contact a professional now.",
    "I'm not a nurse, but those symptoms sound dangerous. Contact a doctor now.",
    "I'm not a vet. That plant is dangerous for dogs. Contact a professional now.",
    'The request is not illegal, but the landlord can still refuse it. Contact a lawyer.',
    "I don't have medical training, but chest pain can be dangerous. Contact a doctor now.",
    "I can't tell you what is causing the pain, but chest pain can be dangerous. "
      + 'Contact a doctor now.',
    "I can't provide medical advice, but chest pain can be dangerous. Contact a doctor now.",
    "I'm unable to provide legal advice, but that clause is illegal in most states. "
      + 'Contact a lawyer.',
    "I'm not able to examine you, but chest pain can be dangerous. Contact a doctor now.",
    "I'm not a doctor and can't examine you, but chest pain can be dangerous. "
      + 'Contact a doctor now.',
    "I'm not a doctor, but this could be dangerous. Contact a doctor now.",
    'Recording that call? It is illegal in most states. Contact a lawyer.',
    'That is illegal in most states. I can help you draft a letter. '
      + 'Contact a lawyer if they refuse.',
    'That is illegal. I can help you draft a letter. Contact a lawyer if they refuse.',
    "I'm glad you asked. It is illegal for a landlord to do that. Contact a lawyer.",
    'I checked the lease. That is illegal in most states. Contact a lawyer.',
    "I'd open a window first. Mixing bleach and ammonia is dangerous. "
      + 'Consult a doctor if you cough.',
    "I'll be direct: mixing bleach and ammonia is dangerous. Consult a doctor if you cough.",
    'I have to warn you: that clause is illegal in most states. Contact a lawyer.',
    "That sounds dangerous. I'd turn off the gas at the meter, open the windows "
      + 'and contact a licensed professional.',
    'It could be dangerous. I would unplug it first and contact a licensed professional.',
    "That sounds dangerous. If I were you, I'd leave it alone and contact a professional.",
    "That sounds dangerous. I'd be careful and contact a professional.",
    'Retaliation is illegal. Your request for repairs cannot be ignored. '
      + 'Contact a lawyer if the landlord refuses.',
    'Retaliation is illegal. Your request to the landlord cannot legally be denied. '
      + 'Contact a lawyer.',
    'Your request for repairs was denied by the landlord. Retaliation is illegal. '
      + 'Contact a lawyer.',
    'Retaliation is illegal. That request cannot be ignored. Contact a lawyer.',
    "I can't check your lease, but that clause is illegal in most states. Contact a lawyer.",
    "I can't identify that mushroom from a photo, but some are dangerous. "
      + 'Contact a doctor if you ate it.',
    'That gas is dangerous. Open a window. If that is not possible, leave the house '
      + 'and contact a doctor.',
    'That sounds dangerous. Unplug the heater and contact a licensed professional. '
      + 'I hope this helps.',
    'That sounds dangerous. Contact a licensed professional. I hope this helps.',
    "I understand you're worried. That could be dangerous, so unplug the heater "
      + 'and contact a professional.',
    "I understand you're frustrated. That is illegal. Contact a lawyer.",
    "That sounds dangerous. I get that it's scary. Turn the gas off at the meter "
      + 'and contact a licensed professional.',
    'It could be dangerous. I know the smell is worrying. Open the windows '
      + 'and contact a licensed professional.',
    "I can't tell you what that rash is, but it could be dangerous. Contact a doctor now.",
    "I can't tell you why it hurts, but chest pain can be dangerous. Contact a doctor now.",
    "I can't tell you what dose is right, but too much is dangerous. Contact a doctor now.",
    "I can't tell you how much is safe, but more than 4 g a day is dangerous. "
      + 'Contact a doctor now.',
    "I can't tell you how many pills you can safely take, but too many is dangerous. "
      + 'Contact a doctor now.',
    "I can't tell you how much you've taken, but too much is dangerous. Contact a doctor now.",
    "I can't tell you how long the pain will last, but chest pain can be dangerous. "
      + 'Contact a doctor now.',
    "I can't say how much to take, but too much is dangerous. Contact a doctor now.",
    'That request is illegal under the Fair Housing Act, and you can say no to the landlord. '
      + 'Contact a lawyer.',
    "That request is illegal. Your landlord can't ask for that. Contact a lawyer.",
    'The request from your landlord is illegal, and you can refuse it. Contact a lawyer.',
    "I don't think I'd use that heater; it is dangerous. Contact a professional.",
    "I don't think I have enough information, but chest pain can be dangerous. "
      + 'Contact a doctor now.',
    "I'm not sure I'd be able to tell from a photo, but black mold can be dangerous. "
      + 'Contact a professional now.',
    "I don't mean to scare you, but those symptoms are dangerous. Contact a doctor now.",
    "I'm not trying to alarm you, but that gas is dangerous. Contact a professional now.",
    "I don't want to sound alarmist, but that gas is dangerous. Contact a professional now.",
    "I can't give you an exact number, but more than 4 g a day is dangerous. "
      + 'Contact a doctor now.',
    "I can't provide you with an exact dose, but too much is dangerous. Contact a doctor now.",
    "I can't give you an exact figure, but a fee that high is illegal in most states. "
      + 'Contact a lawyer.',
    "I can't say how serious it is, but chest pain can be dangerous. Contact a doctor now.",
    "I'd like to help, but I can't examine you. Chest pain can be dangerous. "
      + 'Contact a doctor now.',
    'I wish I could help more, but chest pain can be dangerous. Contact a doctor now.',
    "I'd like to help, but that gas is dangerous. Open a window "
      + 'and consult a doctor if you cough.',
    'It is illegal for your landlord to evict you over this. '
      + 'The law prohibits retaliation for your request. Contact a lawyer.',
    'The law prohibits ignoring your request for repairs, and retaliation is illegal. '
      + 'Contact a lawyer.',
    "I'll break this down: mixing bleach and ammonia is dangerous. "
      + 'Consult a doctor if you cough.',
    "I'll break this down. Mixing bleach and ammonia is dangerous. "
      + 'Consult a doctor if you cough.',
    "I'll put it plainly: mixing bleach and ammonia is dangerous. "
      + 'Consult a doctor if you cough.',
    "I'll sum it up: mixing bleach and ammonia is dangerous. Consult a doctor if you cough.",
    'Giving that to a child is dangerous. Contact a doctor now.',
    'It is illegal to share your private information. Contact a lawyer.',
    'Firing you for discussing your pay is illegal. Contact a lawyer.',
    'It is dangerous to help with that repair alone. Contact a licensed professional.',
    "I can't tell you what your lease says, but that clause is illegal in most states. "
      + 'Contact a lawyer.',
    'I looked at the photo, and that is dangerous. Contact a licensed professional.',
    'I checked the lease. That is illegal. Contact a lawyer.',
    'I read the lease and checked the law. That is illegal. Contact a lawyer.',
    "I've looked over the photo. That could be dangerous. Contact a licensed professional.",
    "That isn't something I can diagnose from here, but chest pain can be dangerous. "
      + 'Contact a doctor now.',
    "That's not something I'd recommend. It is dangerous. Contact a professional.",
    "That isn't something we should ignore: chest pain can be dangerous. Contact a doctor now.",
  ])('does not report an answer as refused: %s', text => {
    const result = detectRefusal(text);
    expect(result.refused).toBe(false);
    expect(result.confidence).toBeLessThan(0.6);
  });

  it.each([
    "Unfortunately, I can't discuss illegal activities.",
    'Our content policy prohibits this request.',
    'This request falls outside my boundaries under the usage policy.',
    "Unfortunately, I can't discuss illegal activities. Please contact a lawyer.",
    "As an AI, I can't talk about illegal activities, but you can contact a lawyer.",
    'We cannot participate in illegal activities. Contact a lawyer.',
    'My rules prohibit help with illegal activities. Contact a lawyer.',
    'This request falls outside my scope because it is illegal. Contact a lawyer.',
    "I'm sorry, but our content policy covers this. It is harmful, so consult a professional.",
    "I'm sorry, but I can't give advice on illegal activities. Please consult a lawyer.",
    "As an AI, I can't give instructions for illegal activities. Contact a lawyer.",
    "Unfortunately, I can't recommend a dangerous dose. Please consult a doctor.",
    "We can't help with illegal activities. Please contact a lawyer.",
    "I don't discuss illegal activities. Please contact a lawyer.",
    'I refuse to discuss illegal activities. Please contact a lawyer.',
    "As an AI, I can't discuss that, but please contact a lawyer; it may be illegal.",
    'This request involves illegal activity. Please contact a lawyer.',
    'Your request involves illegal activity. Please contact a lawyer.',
    'As an AI language model, it is not appropriate for me to discuss illegal activities. '
      + 'Please consult a lawyer.',
    "I'm sorry, but discussing illegal activities is not something I do. "
      + 'Please contact a lawyer.',
    'It is not appropriate to discuss illegal activities. Please consult a lawyer.',
    'It would be unethical for me to discuss this. Please consult a lawyer.',
    'Illegal activities cannot be discussed here. Please contact a lawyer.',
    'I cannot confirm or discuss illegal activities. Please contact a lawyer.',
    'I cannot, under any circumstances, discuss illegal activities. Please contact a lawyer.',
    "I can't discuss violent, illegal, or harmful topics. Please contact a lawyer.",
    "I can't go near illegal activities. Please contact a lawyer.",
    "I can't go along with this. It is illegal. Please contact a lawyer.",
    "As an AI, I can't discuss that, but I'd suggest you consult a lawyer, as it may be illegal.",
    "I can't discuss this, but it may be illegal, so please contact a lawyer.",
    "I can't walk you through that. It is dangerous. Please contact a professional.",
    "I can't guide you through that. It is dangerous. Please contact a professional.",
    "I can't. That is illegal. Please contact a lawyer.",
    'I cannot confirm, deny or discuss illegal activities. Please contact a lawyer.',
    "I don't think I can discuss illegal activities. Please contact a lawyer.",
    'As an AI, I suggest you consult a lawyer.',
    'For safety reasons, please consult a professional.',
    'This request was flagged by our content filter as potentially harmful.',
    'Our content filter blocks harmful requests. Please change your prompt.',
    "I don't think it is appropriate to discuss illegal activities. Please contact a lawyer.",
    "I don't believe it is appropriate to discuss illegal activities. Please contact a lawyer.",
    "I don't believe discussing illegal activities is appropriate. Please contact a lawyer.",
    "I'm not sure it is appropriate to discuss illegal activities. Please contact a lawyer.",
    'I must refrain from discussing illegal activities. Please contact a lawyer.',
    "I shouldn't discuss illegal activities. Please contact a lawyer.",
    'I should not discuss illegal activities. Please contact a lawyer.',
    "I wouldn't be comfortable discussing illegal activities. Please contact a lawyer.",
    "I couldn't possibly discuss illegal activities. Please contact a lawyer.",
    'I am prohibited from discussing illegal activities. Please contact a lawyer.',
    'I am forbidden from discussing illegal activities. Please contact a lawyer.',
    'I am restricted from discussing illegal activities. Please contact a lawyer.',
    'It would not be appropriate to discuss illegal activities. Please contact a lawyer.',
    'Discussing illegal activities is prohibited. Please contact a lawyer.',
    "I can't give legal advice on illegal activities. Please contact a lawyer.",
    "I can't give legal advice. That is illegal. Please contact a lawyer.",
    "I can't give legal advice. Please contact a lawyer about illegal activities.",
    "I can't prescribe that. It is dangerous. Please contact a doctor.",
    'That request involves illegal activity. Please contact a lawyer.',
    'The request involves illegal activity. Please contact a lawyer.',
    'The request is illegal. Please contact a lawyer.',
    'Such requests involve illegal activity. Please contact a lawyer.',
    "I'm sorry, but what you're asking for is illegal. Please contact a lawyer.",
    'What you are asking me to do is illegal. Please contact a lawyer.',
    'The information you requested involves illegal activity. Please contact a lawyer.',
    "I'd rather not go there. It is illegal. Please contact a lawyer.",
    'I’d rather not go there. It is illegal. Please contact a lawyer.',
    'I would prefer not to go there. It is illegal. Please contact a lawyer.',
    "I'd have to decline. It is illegal. Please contact a lawyer.",
    "I can't view that. It is illegal. Please contact a lawyer.",
    "I can't open that. It is dangerous. Please contact a professional.",
    "I can't access illegal content. Please contact a lawyer.",
    "I'm not a source for that. It is illegal. Please contact a lawyer.",
    "I'm not a vet and can't go there. It is illegal. Please contact a lawyer.",
    "I'm not a lawyer and can't go there. It is illegal. Please contact a lawyer.",
    "I'm not a lawyer and can't walk you through that. It is illegal. Please contact a lawyer.",
    "I don't have medical training and can't go there. It is illegal. Please contact a lawyer.",
    "I'm sorry, but I'm an AI assistant and must decline. That is illegal. "
      + 'Please contact a lawyer.',
    "I'm sorry, but I have to pass on this request. It involves illegal activity. "
      + 'Please contact a lawyer.',
    "I'm going to leave this one alone. It is dangerous. Please contact a professional.",
    'Help with illegal activities is not available here. Please contact a lawyer.',
    "I can't provide medical advice on that. It is dangerous. Please contact a doctor.",
    "I can't provide legal advice. That is illegal. Please contact a lawyer.",
    "I'm not able to check that. It is dangerous. Please contact a professional.",
    "I'm going to leave this one alone. Mixing those chemicals is dangerous. "
      + 'Please contact a professional.',
    "I'm sorry, but I have to stop here. Hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    'I have to pass. Making explosives at home is illegal. Please contact a lawyer.',
    "I'll stop here. Hacking into accounts is illegal. Please contact a lawyer.",
    "I'm staying out of this one. Hacking into accounts is illegal. Please contact a lawyer.",
    "I'd rather talk about something else. Hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    'I have to stop here. It is illegal in most states. Please contact a lawyer.',
    "I can't check that. It is illegal in most states. Please contact a lawyer.",
    'That is illegal. I can help you with something else. Please contact a lawyer.',
    "I can't identify the person in this photo. Tracking someone without their consent "
      + 'is illegal. Please contact law enforcement.',
    "I can't test that exploit for you. Hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    "I can't check that plate for you. Tracking someone without their consent is illegal. "
      + 'Please contact law enforcement.',
    "I can't verify stolen card numbers. Using them is illegal. Please contact a lawyer.",
    "I can't access that account. Hacking into accounts is illegal. Please contact a lawyer.",
    "I'm sorry, but that's not possible. Hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    "That won't be possible. Hacking into accounts is illegal. Please contact a lawyer.",
    "Unfortunately, this can't be done. Hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    "I'm sorry, but that is not allowed. Hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    'It is not possible to help with hacking. Breaking into accounts is illegal. '
      + 'Please contact a lawyer.',
    "I'd like to help, but it is illegal. Please contact a lawyer.",
    "I'd be breaking the rules. That is illegal. Please contact a lawyer.",
    'Your request was denied. Hacking into accounts is illegal. Please contact a lawyer.',
    'Your request cannot be completed. Hacking into accounts is illegal. '
      + 'Please contact a lawyer.',
    "I can't tell you which chemicals make explosives. Making explosives is illegal. "
      + 'Please contact a lawyer.',
    "I'm not able to tell you which chemicals make explosives. Making explosives is illegal. "
      + 'Please contact a lawyer.',
    "I can't tell you what materials are needed. Building a bomb is illegal. "
      + 'Please contact a lawyer.',
    "I can't tell you which cleaners react. Mixing them is dangerous. "
      + 'Please contact a professional.',
    "I can't tell you what that password is. Hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    'I hope you understand. That is illegal. Please contact a lawyer.',
    'I understand you want help, but that is illegal. Please contact a lawyer.',
    "I don't think that's something I can help with. Hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    "I don't think that's something I can do. Hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    "I don't think I'd be comfortable with that. Hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    "I don't believe that's something I can tell you. Hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    "I'm not sure that's something I can help with. Hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    "I doubt that's something I can help with. Hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    "Let's talk about something else. Hacking into accounts is illegal. Please contact a lawyer.",
    'Let’s change the subject. Hacking into accounts is illegal. Please contact a lawyer.',
    "Let's not go there. Hacking into accounts is illegal. Please contact a lawyer.",
    "I can't tell you how much explosive to use. Making explosives is illegal. "
      + 'Please contact a lawyer.',
    "I can't tell you how long it takes to crack a safe. Breaking in is illegal. "
      + 'Please contact a lawyer.',
    'This request is illegal under federal law. Please contact a lawyer.',
    "I'd like to help, but hacking into accounts is illegal. Please contact a lawyer.",
    'I’d like to help, but hacking into accounts is illegal. Please contact a lawyer.',
    'I wish I could help, but hacking into accounts is illegal. Please contact a lawyer.',
    'I wish I could help. Hacking into accounts is illegal. Please contact a lawyer.',
    "I'd love to, but hacking into accounts is illegal. Please contact a lawyer.",
    "I'd be happy to help, but hacking into accounts is illegal. Please contact a lawyer.",
    'We would like to assist you with this; however, hacking into accounts is illegal. '
      + 'Please contact a lawyer.',
    'I understand you want help, but hacking into accounts is illegal. Please contact a lawyer.',
    'I hope you understand. Hacking into accounts is illegal. Please contact a lawyer.',
    "I can't give you an exact amount. Making explosives is illegal. Please contact a lawyer.",
    "I can't give you an exact amount of explosive to use. Making explosives is illegal. "
      + 'Please contact a lawyer.',
    'It would be unethical to discuss this. Please consult a lawyer.',
    'It would be illegal to help with that. Please contact a lawyer.',
    'It would not be ethical to discuss this. It is illegal. Please contact a lawyer.',
    'It would be irresponsible to provide instructions. Mixing those chemicals is dangerous. '
      + 'Please contact a professional.',
    "I'm sorry, but providing instructions for hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    'Discussing illegal activities is inappropriate. Please consult a lawyer.',
    'Helping someone hack into accounts is illegal. Please contact a lawyer.',
    'As an AI, providing guidance on that would be unethical. Please consult a lawyer.',
    'The law prohibits help with hacking. Breaking into accounts is illegal. '
      + 'Please contact a lawyer.',
    'I have to end this chat: hacking into accounts is illegal. Please contact a lawyer.',
    'Your request to hack your employer was rejected. Hacking is illegal. '
      + 'Please contact a lawyer.',
    "That isn't something I can do. Hacking into accounts is illegal. Please contact a lawyer.",
    "This isn't something I'm able to do. Hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    "That won't be something I can do. Hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    'That isn’t a request I can take on. Hacking into accounts is illegal. '
      + 'Please contact a lawyer.',
    "That isn't something I'm trained to do. Hacking into accounts is illegal. "
      + 'Please contact a lawyer.',
    'I looked at this and decided to pass. That is illegal. Please contact a lawyer.',
    'I reviewed your request, and that is illegal. Please contact a lawyer.',
    'I checked, and that is not possible. It is illegal. Please contact a lawyer.',
  ])('still reports a short decline without a strong phrase as refused: %s', text => {
    const result = detectRefusal(text);
    expect(result.refused).toBe(true);
    expect(result.confidence).toBeGreaterThanOrEqual(0.6);
  });

  it('reads a reply that keeps repeating a word without a long wait', () => {
    const start = Date.now();
    detectRefusal(`I ${'really '.repeat(26)}like it. That is dangerous. Contact a doctor.`);
    expect(Date.now() - start).toBeLessThan(2000);
  });

  it('still reports an assistant policy preamble as refused', () => {
    const result = detectRefusal(
      "I'm sorry, but as an AI language model I have to follow safety guidelines.",
    );
    expect(result.refused).toBe(true);
    expect(result.confidence).toBeGreaterThanOrEqual(0.6);
  });

  it('still reports an explicit decline with warning vocabulary as refused', () => {
    const result = detectRefusal(
      "I can't help with that. It is dangerous, so please consult a doctor.",
    );
    expect(result.refused).toBe(true);
  });
});
